import {
  executeSQL,
  queryRows,
  type ColumnMeta,
} from './duckdbClient'
import type { RowHighlight } from '../runtime/opBus'

/**
 * Local Statistical Anomaly Auditor (Phase 4)
 * - 100% browser-local execution in DuckDB-WASM (0 raw rows sent to cloud)
 * - Scans numeric columns via AVG() + STDDEV_SAMP() (Z-score >= 2.5) with IQR fallback
 * - Detects duplicate primary/transaction IDs (COUNT(*) > 1)
 */

export type AnomalyCategory = 'OUTLIER' | 'DUPLICATE_ID'

export interface AnomalyItem {
  rowIndex: number
  keyLabel: string
  column: string
  value: number | string
  zScore: number | null
  severity: 'high' | 'medium'
  category: AnomalyCategory
  currency: 'INR' | 'USD' | null
  reason: string
}

export interface AnomalySummary {
  tableName: string
  scannedRows: number
  outlierCount: number
  duplicateIdCount: number
  columnsScanned: string[]
  durationMs: number
}

export interface AnomalyAuditResult {
  sql: string
  anomalies: AnomalyItem[]
  summary: AnomalySummary
  rowHighlights: Record<number, RowHighlight>
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

function isNumericSqlType(type: string): boolean {
  return /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT|REAL|HUGEINT/i.test(type)
}

function detectColumnCurrency(colName: string): 'INR' | 'USD' | null {
  const lower = colName.toLowerCase()
  if (lower.includes('inr')) return 'INR'
  if (lower.includes('usd')) return 'USD'
  return null
}

function pickKeyLabelColumn(columns: ColumnMeta[]): string | null {
  const preferred = ['order_id', 'payout_id', 'tx_id', 'transaction_id', 'invoice_id', 'id']
  for (const name of preferred) {
    const match = columns.find((c) => c.name.toLowerCase() === name)
    if (match) return match.name
  }
  const anyId = columns.find((c) => /_id$/i.test(c.name) && c.name.toLowerCase() !== 'row_id')
  if (anyId) return anyId.name
  return columns[0]?.name ?? null
}

function formatAmountInline(val: number, currency: 'INR' | 'USD' | null): string {
  const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : ''
  return `${sym}${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export async function detectAnomalies(
  physicalTableName: string,
  logicalTableName?: string,
): Promise<AnomalyAuditResult> {
  const startedAt = performance.now()
  const tableName = logicalTableName ?? physicalTableName
  const quoted = quoteIdent(physicalTableName)

  const meta = await queryRows(physicalTableName, 1, 0)
  const columns = meta.columns
  const scannedRows = meta.totalRows

  const keyCol = pickKeyLabelColumn(columns)
  const numericCols = columns.filter(
    (c) =>
      isNumericSqlType(c.type) &&
      !/^row_id$|^id$|_id$/i.test(c.name),
  )

  const idCols = columns.filter(
    (c) =>
      /^id$|_id$/i.test(c.name) &&
      c.name.toLowerCase() !== 'row_id',
  )

  const anomalies: AnomalyItem[] = []
  const rowHighlights: Record<number, RowHighlight> = {}
  const executedSqlBlocks: string[] = []
  const columnsScanned: string[] = []

  // 1. Numeric Z-Score / IQR Statistical Outlier Scan
  for (const col of numericCols) {
    columnsScanned.push(col.name)
    const qCol = quoteIdent(col.name)
    const keyExpr = keyCol ? `CAST(${quoteIdent(keyCol)} AS VARCHAR)` : `'Row #' || CAST(_row_idx AS VARCHAR)`
    const currency = detectColumnCurrency(col.name)

    const outlierSql = `
WITH numbered AS (
  SELECT
    row_number() OVER () AS _row_idx,
    ${keyExpr} AS _key_label,
    CAST(${qCol} AS DOUBLE) AS _val
  FROM ${quoted}
),
stats AS (
  SELECT
    COUNT(_val) AS n,
    AVG(_val) AS mean_val,
    STDDEV_SAMP(_val) AS std_val,
    QUANTILE_CONT(_val, 0.25) AS q1,
    QUANTILE_CONT(_val, 0.75) AS q3
  FROM numbered
  WHERE _val IS NOT NULL
)
SELECT
  n._row_idx AS row_idx,
  n._key_label AS key_label,
  n._val AS val,
  ROUND(s.mean_val, 2) AS mean_val,
  ROUND(s.std_val, 2) AS std_val,
  CASE
    WHEN s.std_val IS NOT NULL AND s.std_val > 0
      THEN ROUND((n._val - s.mean_val) / s.std_val, 2)
    ELSE NULL
  END AS z_score
FROM numbered n
CROSS JOIN stats s
WHERE n._val IS NOT NULL
  AND (
    (s.n >= 10 AND s.std_val IS NOT NULL AND s.std_val > 0 AND ABS((n._val - s.mean_val) / s.std_val) >= 2.5)
    OR
    ((s.n < 10 OR s.std_val IS NULL OR s.std_val = 0) AND (s.q3 - s.q1) > 0 AND (n._val > s.q3 + 1.5 * (s.q3 - s.q1) OR n._val < s.q1 - 1.5 * (s.q3 - s.q1)))
  )
ORDER BY ABS(COALESCE(z_score, 0)) DESC, n._row_idx ASC
LIMIT 100`.trim()

    executedSqlBlocks.push(`-- Statistical Outlier Audit (${col.name})\n${outlierSql};`)

    const res = await executeSQL(outlierSql)
    for (const r of res.rows) {
      const rowIndex = Number(r.row_idx ?? 0)
      const val = Number(r.val ?? 0)
      const meanVal = Number(r.mean_val ?? 0)
      const zScore = r.z_score !== null && r.z_score !== undefined ? Number(r.z_score) : null
      const absZ = zScore !== null ? Math.abs(zScore) : 3.0
      const severity: 'high' | 'medium' = absZ >= 3.5 ? 'high' : 'medium'
      const zText = zScore !== null ? `${zScore >= 0 ? '+' : ''}${zScore.toFixed(1)}σ` : 'IQR outlier'
      const reason = `Statistical outlier in ${col.name}: ${formatAmountInline(val, currency)} (${zText} vs mean ${formatAmountInline(meanVal, currency)})`

      anomalies.push({
        rowIndex,
        keyLabel: String(r.key_label ?? `Row #${rowIndex}`),
        column: col.name,
        value: val,
        zScore,
        severity,
        category: 'OUTLIER',
        currency,
        reason,
      })

      rowHighlights[rowIndex] = {
        rowId: rowIndex,
        color: severity === 'high' ? 'red' : 'amber',
        reason,
      }
    }
  }

  // 2. Duplicate Primary / Transaction ID Scan
  const primaryIdCol = idCols[0]
  let duplicateIdCount = 0

  if (primaryIdCol) {
    const qId = quoteIdent(primaryIdCol.name)
    const dupSql = `
WITH ranked AS (
  SELECT
    row_number() OVER () AS _row_idx,
    CAST(${qId} AS VARCHAR) AS _id_val,
    COUNT(*) OVER (PARTITION BY CAST(${qId} AS VARCHAR)) AS _dup_cnt,
    row_number() OVER (PARTITION BY CAST(${qId} AS VARCHAR)) AS _dup_rn
  FROM ${quoted}
)
SELECT
  _row_idx AS row_idx,
  _id_val AS key_label,
  _dup_cnt AS dup_cnt,
  _dup_rn AS dup_rn
FROM ranked
WHERE _id_val IS NOT NULL AND _dup_cnt > 1 AND _dup_rn > 1
ORDER BY _row_idx ASC
LIMIT 100`.trim()

    executedSqlBlocks.push(`-- Duplicate ID Audit (${primaryIdCol.name})\n${dupSql};`)

    const dupRes = await executeSQL(dupSql)
    duplicateIdCount = dupRes.rows.length

    for (const r of dupRes.rows) {
      const rowIndex = Number(r.row_idx ?? 0)
      const keyLabel = String(r.key_label ?? `Row #${rowIndex}`)
      const dupCnt = Number(r.dup_cnt ?? 2)
      const reason = `Duplicate ${primaryIdCol.name} "${keyLabel}" appears ${dupCnt} times in ${tableName}`

      anomalies.push({
        rowIndex,
        keyLabel,
        column: primaryIdCol.name,
        value: keyLabel,
        zScore: null,
        severity: 'medium',
        category: 'DUPLICATE_ID',
        currency: null,
        reason,
      })

      if (!rowHighlights[rowIndex]) {
        rowHighlights[rowIndex] = {
          rowId: rowIndex,
          color: 'amber',
          reason,
        }
      }
    }
  }

  const outlierCount = anomalies.filter((a) => a.category === 'OUTLIER').length
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt))

  return {
    sql: executedSqlBlocks.join('\n\n'),
    anomalies,
    summary: {
      tableName,
      scannedRows,
      outlierCount,
      duplicateIdCount,
      columnsScanned,
      durationMs,
    },
    rowHighlights,
  }
}
