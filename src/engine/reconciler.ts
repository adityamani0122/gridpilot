import {
  executeSQL,
  queryRows,
  type ColumnMeta,
} from './duckdbClient'
import type { HighlightColor, RowHighlight } from '../runtime/opBus'

/**
 * Local-First Multi-Table Reconciliation Engine (Phase 4)
 * - 100% browser-local execution inside DuckDB-WASM (0 raw rows uploaded)
 * - Auto-infers join keys, primary amount columns, and optional gateway fee columns
 * - Materializes queryable `reconciliation_audit` table with full variance breakdown
 */

export type ReconcileStatus =
  | 'MATCHED'
  | 'AMOUNT_VARIANCE'
  | 'MISSING_IN_PAYOUTS'
  | 'ORPHAN_IN_PAYOUTS'
  | 'DUPLICATE_PAYOUT'

export interface ReconciliationPlan {
  leftTable: string
  rightTable: string
  leftPhysicalTable: string
  rightPhysicalTable: string
  joinKey: string
  leftAmountColumn: string
  rightAmountColumn: string
  feeColumn: string | null
  tolerance: number
  currency: 'INR' | 'USD' | null
}

export interface ReconciliationSummary {
  leftTable: string
  rightTable: string
  resultTableName: string
  joinKey: string
  totalRows: number
  matchedCount: number
  matchRatePct: number
  missingCount: number
  orphanCount: number
  varianceCount: number
  duplicatePayoutCount: number
  totalLeftAmount: number
  totalRightAmount: number
  netVarianceAmount: number
  currency: 'INR' | 'USD' | null
  durationMs: number
}

export interface ReconciliationDiscrepancy {
  rowIndex: number
  key: string
  category: ReconcileStatus
  leftAmount: number | null
  rightAmount: number | null
  feeAmount: number | null
  variance: number
  severity: 'high' | 'medium'
  reason: string
}

export interface ReconciliationResult {
  resultTableName: string
  plan: ReconciliationPlan
  sql: string
  summary: ReconciliationSummary
  discrepancies: ReconciliationDiscrepancy[]
  rowHighlights: Record<number, RowHighlight>
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

function isNumericSqlType(type: string): boolean {
  return /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT|REAL|HUGEINT/i.test(type)
}

const PRIORITY_JOIN_KEYS = [
  'order_id',
  'tx_id',
  'transaction_id',
  'invoice_id',
  'payment_id',
  'reference_id',
  'id',
]

function pickJoinKey(leftCols: ColumnMeta[], rightCols: ColumnMeta[]): string {
  const rightSet = new Set(rightCols.map((c) => c.name.toLowerCase()))
  const shared = leftCols.filter((c) => rightSet.has(c.name.toLowerCase()))

  for (const preferred of PRIORITY_JOIN_KEYS) {
    const match = shared.find((c) => c.name.toLowerCase() === preferred)
    if (match) return match.name
  }

  const sharedId = shared.find((c) => /_id$/i.test(c.name))
  if (sharedId) return sharedId.name

  if (shared.length > 0) return shared[0].name

  throw new Error(
    'No shared join key column found between the two tables. Ensure both tables share an ID column such as order_id or tx_id.',
  )
}

function pickAmountColumn(
  cols: ColumnMeta[],
  side: 'left' | 'right',
): string {
  const numericCols = cols.filter(
    (c) =>
      isNumericSqlType(c.type) &&
      !/^row_id$|^id$|_id$/i.test(c.name) &&
      !/fee|commission|charge|tax/i.test(c.name),
  )

  const patterns =
    side === 'right'
      ? [/settled.*amount|payout.*amount|bank.*amount/i, /amount|settled|payout|bank|total|net|value/i]
      : [/order.*amount|ledger.*amount|gross.*amount/i, /amount|ledger|total|net|value|price/i]

  for (const re of patterns) {
    const match = numericCols.find((c) => re.test(c.name))
    if (match) return match.name
  }

  if (numericCols.length > 0) return numericCols[0].name

  throw new Error(
    `Could not identify a numeric amount column in the ${side} table.`,
  )
}

function pickFeeColumn(cols: ColumnMeta[]): string | null {
  const match = cols.find(
    (c) =>
      isNumericSqlType(c.type) &&
      /fee|commission|charge/i.test(c.name) &&
      !/^id$|_id$/i.test(c.name),
  )
  return match ? match.name : null
}

function detectCurrency(
  leftAmountCol: string,
  rightAmountCol: string,
): 'INR' | 'USD' | null {
  const combined = `${leftAmountCol} ${rightAmountCol}`.toLowerCase()
  if (combined.includes('inr')) return 'INR'
  if (combined.includes('usd')) return 'USD'
  return null
}

export async function inferReconciliationPlan(
  leftTable: string,
  rightTable: string,
  physicalOverrides?: {
    leftPhysicalTable?: string
    rightPhysicalTable?: string
  },
): Promise<ReconciliationPlan> {
  const leftPhysical = physicalOverrides?.leftPhysicalTable ?? leftTable
  const rightPhysical = physicalOverrides?.rightPhysicalTable ?? rightTable

  const [leftMeta, rightMeta] = await Promise.all([
    queryRows(leftPhysical, 1, 0),
    queryRows(rightPhysical, 1, 0),
  ])

  const joinKey = pickJoinKey(leftMeta.columns, rightMeta.columns)
  const leftAmountColumn = pickAmountColumn(leftMeta.columns, 'left')
  const rightAmountColumn = pickAmountColumn(rightMeta.columns, 'right')
  const feeColumn = pickFeeColumn(rightMeta.columns)
  const currency = detectCurrency(leftAmountColumn, rightAmountColumn)

  return {
    leftTable,
    rightTable,
    leftPhysicalTable: leftPhysical,
    rightPhysicalTable: rightPhysical,
    joinKey,
    leftAmountColumn,
    rightAmountColumn,
    feeColumn,
    tolerance: 1.0,
    currency,
  }
}

export async function reconcileTables(
  leftTable: string,
  rightTable: string,
  planOverride?: Partial<ReconciliationPlan>,
): Promise<ReconciliationResult> {
  const startedAt = performance.now()

  const inferred = await inferReconciliationPlan(leftTable, rightTable, {
    leftPhysicalTable: planOverride?.leftPhysicalTable,
    rightPhysicalTable: planOverride?.rightPhysicalTable,
  })

  const plan: ReconciliationPlan = {
    ...inferred,
    ...planOverride,
  }

  const resultTableName = 'reconciliation_audit'
  const qLeft = quoteIdent(plan.leftPhysicalTable)
  const qRight = quoteIdent(plan.rightPhysicalTable)
  const qKey = quoteIdent(plan.joinKey)
  const qLeftAmt = quoteIdent(plan.leftAmountColumn)
  const qRightAmt = quoteIdent(plan.rightAmountColumn)
  const tol = Number(plan.tolerance ?? 1.0)

  // Materialize a deterministic local audit table inside DuckDB-WASM
  const selectSql = `
WITH left_dedup AS (
  SELECT
    CAST(${qKey} AS VARCHAR) AS join_key,
    CAST(${qLeftAmt} AS DOUBLE) AS left_amount
  FROM ${qLeft}
  WHERE ${qKey} IS NOT NULL
  QUALIFY row_number() OVER (PARTITION BY CAST(${qKey} AS VARCHAR)) = 1
),
right_ranked AS (
  SELECT
    CAST(${qKey} AS VARCHAR) AS join_key,
    CAST(${qRightAmt} AS DOUBLE) AS right_amount,
    ${plan.feeColumn ? `COALESCE(CAST(${quoteIdent(plan.feeColumn)} AS DOUBLE), 0.0)` : '0.0'} AS fee_amount,
    COUNT(*) OVER (PARTITION BY CAST(${qKey} AS VARCHAR)) AS right_dup_count,
    row_number() OVER (PARTITION BY CAST(${qKey} AS VARCHAR)) AS right_rn
  FROM ${qRight}
  WHERE ${qKey} IS NOT NULL
),
joined AS (
  SELECT
    COALESCE(l.join_key, r.join_key) AS ${qKey},
    l.left_amount,
    r.right_amount,
    COALESCE(r.fee_amount, 0.0) AS fee_amount,
    CASE
      WHEN l.join_key IS NOT NULL AND r.join_key IS NULL THEN ROUND(-l.left_amount, 2)
      WHEN l.join_key IS NULL AND r.join_key IS NOT NULL THEN ROUND(r.right_amount, 2)
      WHEN r.right_rn > 1 THEN ROUND(r.right_amount, 2)
      ELSE ROUND((r.right_amount + COALESCE(r.fee_amount, 0.0)) - l.left_amount, 2)
    END AS variance_amount,
    CASE
      WHEN l.join_key IS NOT NULL AND r.join_key IS NULL THEN 'MISSING_IN_PAYOUTS'
      WHEN l.join_key IS NULL AND r.join_key IS NOT NULL THEN 'ORPHAN_IN_PAYOUTS'
      WHEN r.right_rn > 1 THEN 'DUPLICATE_PAYOUT'
      WHEN ABS((r.right_amount + COALESCE(r.fee_amount, 0.0)) - l.left_amount) <= ${tol} THEN 'MATCHED'
      ELSE 'AMOUNT_VARIANCE'
    END AS reconcile_status,
    CASE
      WHEN l.join_key IS NOT NULL AND r.join_key IS NULL THEN 'Order present in ${plan.leftTable} but missing from ${plan.rightTable}'
      WHEN l.join_key IS NULL AND r.join_key IS NOT NULL THEN 'Settlement found in ${plan.rightTable} with no matching order in ${plan.leftTable}'
      WHEN r.right_rn > 1 THEN 'Duplicate settlement row #' || CAST(r.right_rn AS VARCHAR) || ' of ' || CAST(r.right_dup_count AS VARCHAR) || ' for same ${plan.joinKey}'
      WHEN ABS((r.right_amount + COALESCE(r.fee_amount, 0.0)) - l.left_amount) <= ${tol} THEN 'Matched within tolerance${plan.feeColumn ? ' (net of fee)' : ''}'
      ELSE 'Net settlement differs from expected amount by ' || CAST(ROUND((r.right_amount + COALESCE(r.fee_amount, 0.0)) - l.left_amount, 2) AS VARCHAR)
    END AS audit_reason
  FROM left_dedup l
  FULL OUTER JOIN right_ranked r
    ON l.join_key = r.join_key
)
SELECT
  CAST(row_number() OVER (ORDER BY ${qKey}, CASE reconcile_status WHEN 'DUPLICATE_PAYOUT' THEN 2 ELSE 1 END) AS INTEGER) AS row_id,
  ${qKey},
  left_amount,
  right_amount,
  fee_amount,
  variance_amount,
  reconcile_status,
  audit_reason
FROM joined
ORDER BY row_id`.trim()

  const fullSql = `CREATE OR REPLACE TABLE ${quoteIdent(resultTableName)} AS (\n${selectSql}\n)`
  await executeSQL(fullSql)

  const queryRes = await queryRows(resultTableName)
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt))

  let matchedCount = 0
  let missingCount = 0
  let orphanCount = 0
  let varianceCount = 0
  let duplicatePayoutCount = 0
  let totalLeftAmount = 0
  let totalRightAmount = 0
  let netVarianceAmount = 0

  const discrepancies: ReconciliationDiscrepancy[] = []
  const rowHighlights: Record<number, RowHighlight> = {}

  for (const row of queryRes.rows) {
    const rowIndex = Number(row.row_id ?? 0)
    const key = String(row[plan.joinKey] ?? '')
    const leftAmount =
      row.left_amount !== null && row.left_amount !== undefined
        ? Number(row.left_amount)
        : null
    const rightAmount =
      row.right_amount !== null && row.right_amount !== undefined
        ? Number(row.right_amount)
        : null
    const feeAmount =
      row.fee_amount !== null && row.fee_amount !== undefined
        ? Number(row.fee_amount)
        : null
    const variance = Number(row.variance_amount ?? 0)
    const status = String(row.reconcile_status ?? 'MATCHED') as ReconcileStatus
    const reason = String(row.audit_reason ?? '')

    if (leftAmount !== null && status !== 'DUPLICATE_PAYOUT') {
      totalLeftAmount += leftAmount
    }
    if (rightAmount !== null) {
      totalRightAmount += rightAmount
    }

    if (status === 'MATCHED') {
      matchedCount += 1
      continue
    }

    netVarianceAmount += variance

    let color: HighlightColor = 'red'
    let severity: 'high' | 'medium' = 'high'

    if (status === 'AMOUNT_VARIANCE') {
      varianceCount += 1
      color = 'amber'
      severity = 'medium'
    } else if (status === 'MISSING_IN_PAYOUTS') {
      missingCount += 1
    } else if (status === 'ORPHAN_IN_PAYOUTS') {
      orphanCount += 1
    } else if (status === 'DUPLICATE_PAYOUT') {
      duplicatePayoutCount += 1
    }

    rowHighlights[rowIndex] = {
      rowId: rowIndex,
      color,
      reason,
    }

    discrepancies.push({
      rowIndex,
      key,
      category: status,
      leftAmount,
      rightAmount,
      feeAmount,
      variance: Number(variance.toFixed(2)),
      severity,
      reason,
    })
  }

  const totalRows = queryRes.totalRows
  const matchRatePct =
    totalRows > 0 ? Number(((matchedCount / totalRows) * 100).toFixed(1)) : 0

  return {
    resultTableName,
    plan,
    sql: fullSql,
    summary: {
      leftTable: plan.leftTable,
      rightTable: plan.rightTable,
      resultTableName,
      joinKey: plan.joinKey,
      totalRows,
      matchedCount,
      matchRatePct,
      missingCount,
      orphanCount,
      varianceCount,
      duplicatePayoutCount,
      totalLeftAmount: Number(totalLeftAmount.toFixed(2)),
      totalRightAmount: Number(totalRightAmount.toFixed(2)),
      netVarianceAmount: Number(netVarianceAmount.toFixed(2)),
      currency: plan.currency,
      durationMs,
    },
    discrepancies,
    rowHighlights,
  }
}
