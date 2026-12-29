import {
  executeSQL,
  queryRows,
  type ColumnMeta,
} from './duckdbClient'

/**
 * Deterministic Local Profiler & PII Scanner (Phase 3)
 * - 100% browser-local execution inside DuckDB-WASM (0 LLM calls, 0 rows uploaded)
 * - Computes exact/ID duplicates, null %, distinct counts, numeric min/max/avg
 * - Detects PII columns (email, phone, pan, aadhaar, ssn, person_name)
 * - Detects mixed date formats & leading/trailing whitespace issues
 * - Generates safe, undoable DuckDB SQL for PII masking & deduplication
 */

export type PiiType = 'email' | 'phone' | 'pan' | 'aadhaar' | 'ssn' | 'person_name'

export interface PiiColumnDetection {
  column: string
  piiType: PiiType
  matchRate: number
}

export interface MixedDateColumnIssue {
  column: string
  formatsDetected: string[]
}

export interface WhitespaceColumnIssue {
  column: string
  affectedSampleCount: number
}

export interface DuplicateIdColumnInfo {
  column: string
  duplicateCount: number
}

export interface ColumnProfile {
  name: string
  type: string
  nullCount: number
  nullPct: number
  distinctCount: number
  min?: number | null
  max?: number | null
  avg?: number | null
  piiType: PiiType | null
}

export interface TableProfile {
  tableName: string
  physicalTableName: string
  totalRows: number
  columnCount: number
  exactDuplicateRows: number
  duplicateIdColumns: DuplicateIdColumnInfo[]
  columns: ColumnProfile[]
  piiColumns: PiiColumnDetection[]
  mixedDateColumns: MixedDateColumnIssue[]
  whitespaceColumns: WhitespaceColumnIssue[]
  durationMs: number
  generatedAt: string
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

function isNumericSqlType(type: string): boolean {
  return /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT|REAL|HUGEINT/i.test(type)
}

function isStringSqlType(type: string): boolean {
  return /VARCHAR|CHAR|TEXT|STRING/i.test(type)
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const INDIAN_PHONE_RE = /^(\+?91[\s-]?)?[6-9]\d{9}$/
const INTL_PHONE_RE = /^\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}$/
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/
const AADHAAR_RE = /^\d{4}[\s-]?\d{4}[\s-]?\d{4}$/
const SSN_RE = /^\d{3}-\d{2}-\d{4}$/
const PERSON_NAME_COL_RE =
  /(^|_)(customer_name|full_name|first_name|last_name|person_name|buyer_name|recipient_name|user_name|name)$/i
const MASKED_VALUE_RE = /\*{3,}/

function detectDateFormatFamily(val: string): string | null {
  const s = val.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'YYYY-MM-DD'
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return 'DD/MM/YYYY'
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return 'MM-DD-YYYY'
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(s)) return 'YYYY/MM/DD'
  return null
}

function detectPiiForColumn(
  col: ColumnMeta,
  sampleValues: string[],
): PiiColumnDetection | null {
  if (sampleValues.length === 0) return null

  // Skip columns that are already masked (e.g. a***@domain or ******3210)
  const maskedCount = sampleValues.filter((v) => MASKED_VALUE_RE.test(v)).length
  if (maskedCount / sampleValues.length >= 0.5) {
    return null
  }

  const total = sampleValues.length
  const lowerCol = col.name.toLowerCase()

  const emailMatches = sampleValues.filter((v) => EMAIL_RE.test(v.trim())).length
  if (emailMatches / total >= 0.4) {
    return {
      column: col.name,
      piiType: 'email',
      matchRate: Number((emailMatches / total).toFixed(2)),
    }
  }

  const panMatches = sampleValues.filter((v) => PAN_RE.test(v.trim())).length
  if (panMatches / total >= 0.4) {
    return {
      column: col.name,
      piiType: 'pan',
      matchRate: Number((panMatches / total).toFixed(2)),
    }
  }

  const ssnMatches = sampleValues.filter((v) => SSN_RE.test(v.trim())).length
  if (ssnMatches / total >= 0.4) {
    return {
      column: col.name,
      piiType: 'ssn',
      matchRate: Number((ssnMatches / total).toFixed(2)),
    }
  }

  const aadhaarMatches = sampleValues.filter((v) => AADHAAR_RE.test(v.trim())).length
  if (aadhaarMatches / total >= 0.4 && /aadhaar|uid|national/i.test(lowerCol)) {
    return {
      column: col.name,
      piiType: 'aadhaar',
      matchRate: Number((aadhaarMatches / total).toFixed(2)),
    }
  }

  const phoneMatches = sampleValues.filter((v) => {
    const trimmed = v.trim()
    return INDIAN_PHONE_RE.test(trimmed) || INTL_PHONE_RE.test(trimmed)
  }).length
  if (phoneMatches / total >= 0.4) {
    return {
      column: col.name,
      piiType: 'phone',
      matchRate: Number((phoneMatches / total).toFixed(2)),
    }
  }

  if (PERSON_NAME_COL_RE.test(lowerCol) && isStringSqlType(col.type)) {
    const alphaNameMatches = sampleValues.filter((v) =>
      /^[A-Za-z][A-Za-z\s.'-]{1,60}$/.test(v.trim()),
    ).length
    if (alphaNameMatches / total >= 0.5) {
      return {
        column: col.name,
        piiType: 'person_name',
        matchRate: Number((alphaNameMatches / total).toFixed(2)),
      }
    }
  }

  return null
}

export async function profileTable(
  physicalTableName: string,
  logicalTableName?: string,
): Promise<TableProfile> {
  const startedAt = performance.now()
  const quoted = quoteIdent(physicalTableName)

  // Sample up to 200 rows locally + get exact DuckDB schema & total count
  const sampleResult = await queryRows(physicalTableName, 200, 0)
  const { columns, rows: sampleRows, totalRows } = sampleResult

  // Exact duplicate row count
  let exactDuplicateRows = 0
  if (totalRows > 0) {
    const distinctRes = await executeSQL(
      `SELECT COUNT(*) AS distinct_rows FROM (SELECT DISTINCT * FROM ${quoted})`,
    )
    const distinctRows = Number(distinctRes.rows[0]?.distinct_rows ?? totalRows)
    exactDuplicateRows = Math.max(0, totalRows - distinctRows)
  }

  // Per-column stats in a single efficient DuckDB aggregate query
  const statSelects: string[] = []
  columns.forEach((col, idx) => {
    const qCol = quoteIdent(col.name)
    statSelects.push(
      `SUM(CASE WHEN ${qCol} IS NULL OR TRIM(CAST(${qCol} AS VARCHAR)) = '' THEN 1 ELSE 0 END) AS null_${idx}`,
    )
    statSelects.push(`COUNT(DISTINCT ${qCol}) AS distinct_${idx}`)
    if (isNumericSqlType(col.type)) {
      statSelects.push(`MIN(CAST(${qCol} AS DOUBLE)) AS min_${idx}`)
      statSelects.push(`MAX(CAST(${qCol} AS DOUBLE)) AS max_${idx}`)
      statSelects.push(`AVG(CAST(${qCol} AS DOUBLE)) AS avg_${idx}`)
    }
  })

  const statsRow =
    statSelects.length > 0 && totalRows > 0
      ? (await executeSQL(`SELECT ${statSelects.join(', ')} FROM ${quoted}`)).rows[0] ?? {}
      : {}

  const piiColumns: PiiColumnDetection[] = []
  const mixedDateColumns: MixedDateColumnIssue[] = []
  const whitespaceColumns: WhitespaceColumnIssue[] = []
  const duplicateIdColumns: DuplicateIdColumnInfo[] = []

  const columnProfiles: ColumnProfile[] = columns.map((col, idx) => {
    const nullCount = Number(statsRow[`null_${idx}`] ?? 0)
    const distinctCount = Number(statsRow[`distinct_${idx}`] ?? 0)
    const nullPct = totalRows > 0 ? Number(((nullCount / totalRows) * 100).toFixed(1)) : 0

    // Duplicate ID check for columns matching id / *_id
    if (/^id$|_id$/i.test(col.name)) {
      const nonNullCount = Math.max(0, totalRows - nullCount)
      const dupCount = Math.max(0, nonNullCount - distinctCount)
      if (dupCount > 0) {
        duplicateIdColumns.push({
          column: col.name,
          duplicateCount: dupCount,
        })
      }
    }

    const sampleStrings = sampleRows
      .map((r) => r[col.name])
      .filter((v): v is string | number => v !== null && v !== undefined && String(v).trim().length > 0)
      .map((v) => String(v))

    const pii = detectPiiForColumn(col, sampleStrings)
    if (pii) {
      piiColumns.push(pii)
    }

    // Mixed date format & whitespace checks on string columns
    if (isStringSqlType(col.type) && sampleStrings.length > 0) {
      const formats = new Set<string>()
      let dateLikeHits = 0
      let whitespaceHits = 0

      for (const raw of sampleStrings) {
        const fmt = detectDateFormatFamily(raw)
        if (fmt) {
          formats.add(fmt)
          dateLikeHits += 1
        }
        if (raw !== raw.trim() || /\s{2,}/.test(raw)) {
          whitespaceHits += 1
        }
      }

      if (formats.size >= 2 && dateLikeHits / sampleStrings.length >= 0.5) {
        mixedDateColumns.push({
          column: col.name,
          formatsDetected: Array.from(formats),
        })
      }

      if (whitespaceHits > 0) {
        whitespaceColumns.push({
          column: col.name,
          affectedSampleCount: whitespaceHits,
        })
      }
    }

    const numericStats = isNumericSqlType(col.type)
      ? {
          min:
            statsRow[`min_${idx}`] !== null && statsRow[`min_${idx}`] !== undefined
              ? Number(statsRow[`min_${idx}`])
              : null,
          max:
            statsRow[`max_${idx}`] !== null && statsRow[`max_${idx}`] !== undefined
              ? Number(statsRow[`max_${idx}`])
              : null,
          avg:
            statsRow[`avg_${idx}`] !== null && statsRow[`avg_${idx}`] !== undefined
              ? Number(Number(statsRow[`avg_${idx}`]).toFixed(2))
              : null,
        }
      : {}

    return {
      name: col.name,
      type: col.type,
      nullCount,
      nullPct,
      distinctCount,
      ...numericStats,
      piiType: pii?.piiType ?? null,
    }
  })

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt))

  return {
    tableName: logicalTableName ?? physicalTableName,
    physicalTableName,
    totalRows,
    columnCount: columns.length,
    exactDuplicateRows,
    duplicateIdColumns,
    columns: columnProfiles,
    piiColumns,
    mixedDateColumns,
    whitespaceColumns,
    durationMs,
    generatedAt: new Date().toISOString(),
  }
}

/**
 * Deterministic DuckDB SQL builder for in-place PII masking (executes via immutable createSnapshot)
 */
export function buildPIIScrubSQL(
  physicalTableName: string,
  allColumns: ColumnMeta[],
  piiColumns: PiiColumnDetection[],
): string {
  const piiMap = new Map<string, PiiType>(
    piiColumns.map((item) => [item.column, item.piiType]),
  )

  const projections = allColumns.map((col) => {
    const q = quoteIdent(col.name)
    const piiType = piiMap.get(col.name)
    if (!piiType) return q

    switch (piiType) {
      case 'email':
        return `CASE WHEN ${q} IS NULL OR position('@' IN CAST(${q} AS VARCHAR)) = 0 THEN CAST(${q} AS VARCHAR) ELSE left(trim(CAST(${q} AS VARCHAR)), 1) || '***@' || split_part(trim(CAST(${q} AS VARCHAR)), '@', 2) END AS ${q}`

      case 'phone':
        return `CASE WHEN ${q} IS NULL OR length(regexp_replace(CAST(${q} AS VARCHAR), '[^0-9]', '', 'g')) < 4 THEN CAST(${q} AS VARCHAR) ELSE '******' || right(regexp_replace(CAST(${q} AS VARCHAR), '[^0-9]', '', 'g'), 4) END AS ${q}`

      case 'person_name':
        return `CASE WHEN ${q} IS NULL OR length(trim(CAST(${q} AS VARCHAR))) = 0 THEN CAST(${q} AS VARCHAR) WHEN position(' ' IN regexp_replace(trim(CAST(${q} AS VARCHAR)), '\\s+', ' ', 'g')) > 0 THEN left(trim(CAST(${q} AS VARCHAR)), 1) || '*** ' || left(split_part(regexp_replace(trim(CAST(${q} AS VARCHAR)), '\\s+', ' ', 'g'), ' ', 2), 1) || '***' ELSE left(trim(CAST(${q} AS VARCHAR)), 1) || '***' END AS ${q}`

      case 'pan':
      case 'aadhaar':
      case 'ssn':
        return `CASE WHEN ${q} IS NULL OR length(trim(CAST(${q} AS VARCHAR))) < 4 THEN CAST(${q} AS VARCHAR) ELSE '******' || right(trim(CAST(${q} AS VARCHAR)), 4) END AS ${q}`
    }
  })

  return `SELECT ${projections.join(', ')} FROM ${quoteIdent(physicalTableName)}`
}

/**
 * Deterministic DuckDB SQL builder for deduplication (by duplicate ID column or exact rows)
 */
export function buildDeduplicateSQL(
  physicalTableName: string,
  duplicateIdColumn?: string,
): string {
  const quotedTable = quoteIdent(physicalTableName)
  if (duplicateIdColumn) {
    return `SELECT * FROM ${quotedTable} QUALIFY row_number() OVER (PARTITION BY ${quoteIdent(duplicateIdColumn)}) = 1`
  }
  return `SELECT DISTINCT * FROM ${quotedTable}`
}

// ============================================================================
// PHASE 5: LOCAL DUCKDB AUTO-CHARTS AGGREGATION ENGINE (GROUP BY)
// ============================================================================

export interface AutoChartPoint {
  name: string
  value: number
  fill: string
  secondaryText?: string
}

export interface AutoChartCardData {
  title: string
  subtitle: string
  valueLabel: string
  currency: 'INR' | 'USD' | null
  isCount?: boolean
  data: AutoChartPoint[]
}

export interface AutoChartsBundle {
  tableName: string
  primaryCard: AutoChartCardData
  secondaryCard: AutoChartCardData
}

function detectCurrencyFromColumns(cols: ColumnMeta[]): 'INR' | 'USD' | null {
  const joined = cols.map((c) => c.name.toLowerCase()).join(' ')
  if (joined.includes('inr')) return 'INR'
  if (joined.includes('usd')) return 'USD'
  return null
}

function formatReconcileLabel(status: string): { label: string; color: string } {
  switch (status) {
    case 'MATCHED':
      return { label: 'Matched', color: '#10B981' }
    case 'MISSING_IN_PAYOUTS':
      return { label: 'Missing', color: '#D92D20' }
    case 'AMOUNT_VARIANCE':
      return { label: 'Variance', color: '#D97706' }
    case 'DUPLICATE_PAYOUT':
      return { label: 'Duplicate', color: '#B42318' }
    case 'ORPHAN_IN_PAYOUTS':
      return { label: 'Orphan', color: '#7C3AED' }
    default:
      return { label: status, color: '#0071E3' }
  }
}

function prettifyColumn(name: string): string {
  return name
    .replace(/_inr$/i, ' (INR)')
    .replace(/_usd$/i, ' (USD)')
    .replace(/_/g, ' ')
    .replace(/\b(id|utr|pii|inr|usd)\b/gi, (m) => m.toUpperCase())
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export async function computeAutoCharts(
  physicalTableName: string,
  logicalTableName: string,
  fallbackCurrency: 'INR' | 'USD' | null = null,
): Promise<AutoChartsBundle> {
  const quoted = quoteIdent(physicalTableName)
  const meta = await queryRows(physicalTableName, 1, 0)
  const columns = meta.columns
  const currency = detectCurrencyFromColumns(columns) ?? fallbackCurrency

  // Mode A: Reconciliation Audit table -> Breakdown + Top Discrepancy Variances
  const isReconciliationAudit =
    logicalTableName === 'reconciliation_audit' ||
    (columns.some((c) => c.name === 'reconcile_status') &&
      columns.some((c) => c.name === 'variance_amount'))

  if (isReconciliationAudit) {
    const keyCol =
      columns.find(
        (c) =>
          c.name !== 'row_id' &&
          c.name !== 'reconcile_status' &&
          c.name !== 'audit_reason' &&
          !isNumericSqlType(c.type),
      )?.name ?? 'row_id'

    const [breakdownRes, topVarRes] = await Promise.all([
      executeSQL(`
        SELECT
          CAST(reconcile_status AS VARCHAR) AS status_key,
          COUNT(*) AS row_count,
          ROUND(SUM(ABS(COALESCE(variance_amount, 0))), 2) AS total_abs_var
        FROM ${quoted}
        GROUP BY 1
        ORDER BY row_count DESC
      `),
      executeSQL(`
        SELECT
          CAST(${quoteIdent(keyCol)} AS VARCHAR) AS item_key,
          ROUND(ABS(COALESCE(variance_amount, 0)), 2) AS abs_var,
          ROUND(COALESCE(variance_amount, 0), 2) AS signed_var,
          CAST(reconcile_status AS VARCHAR) AS status_key
        FROM ${quoted}
        WHERE reconcile_status != 'MATCHED'
        ORDER BY abs_var DESC
        LIMIT 12
      `),
    ])

    const primaryData: AutoChartPoint[] = breakdownRes.rows.map((r) => {
      const status = String(r.status_key ?? '')
      const styled = formatReconcileLabel(status)
      return {
        name: styled.label,
        value: Number(r.row_count ?? 0),
        fill: styled.color,
      }
    })

    const secondaryData: AutoChartPoint[] = topVarRes.rows.map((r) => {
      const status = String(r.status_key ?? '')
      const styled = formatReconcileLabel(status)
      const signed = Number(r.signed_var ?? 0)
      return {
        name: String(r.item_key ?? ''),
        value: Number(r.abs_var ?? 0),
        fill: styled.color,
        secondaryText: `${styled.label} (${signed >= 0 ? '+' : ''}${signed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
      }
    })

    return {
      tableName: logicalTableName,
      primaryCard: {
        title: 'Reconciliation Breakdown',
        subtitle: 'Row count by audit status (DuckDB GROUP BY)',
        valueLabel: 'Rows',
        currency: null,
        isCount: true,
        data: primaryData,
      },
      secondaryCard: {
        title: 'Top Discrepancy Variances',
        subtitle: `Highest absolute variance by ${prettifyColumn(keyCol)}`,
        valueLabel: 'Abs Variance',
        currency,
        data: secondaryData,
      },
    }
  }

  // Mode B: General Dataset -> Category Breakdown + Top 12 Records & Outliers
  const numericCol =
    columns.find(
      (c) =>
        isNumericSqlType(c.type) &&
        !/^row_id$|^id$|_id$/i.test(c.name) &&
        /amount|total|settled|revenue|value|price|balance/i.test(c.name),
    ) ??
    columns.find(
      (c) => isNumericSqlType(c.type) && !/^row_id$|^id$|_id$/i.test(c.name),
    )

  const stringCols = columns.filter(
    (c) =>
      isStringSqlType(c.type) &&
      !/email|phone|utr|name|date|id$/i.test(c.name),
  )

  const preferredCatOrder = [
    'city',
    'payment_method',
    'department',
    'category',
    'merchant',
    'settlement_status',
    'status',
  ]

  let chosenCatCol: string | null = null
  const orderedCandidates = [
    ...preferredCatOrder
      .map((name) => stringCols.find((c) => c.name.toLowerCase() === name))
      .filter((c): c is ColumnMeta => Boolean(c)),
    ...stringCols.filter(
      (c) => !preferredCatOrder.includes(c.name.toLowerCase()),
    ),
  ]

  for (const candidate of orderedCandidates) {
    const distinctRes = await executeSQL(
      `SELECT COUNT(DISTINCT TRIM(CAST(${quoteIdent(candidate.name)} AS VARCHAR))) AS d_cnt FROM ${quoted}`,
    )
    const dCnt = Number(distinctRes.rows[0]?.d_cnt ?? 0)
    if (dCnt >= 2 && dCnt <= 20) {
      chosenCatCol = candidate.name
      break
    }
  }
  if (!chosenCatCol && orderedCandidates.length > 0) {
    chosenCatCol = orderedCandidates[0].name
  }

  const keyLabelCol =
    columns.find((c) =>
      ['order_id', 'payout_id', 'tx_id', 'invoice_id', 'id'].includes(
        c.name.toLowerCase(),
      ),
    )?.name ??
    columns.find((c) => /_id$/i.test(c.name) && c.name.toLowerCase() !== 'row_id')
      ?.name ??
    columns[0]?.name

  let primaryData: AutoChartPoint[] = []
  let primaryTitle = 'Category Breakdown'
  let primarySubtitle = 'Aggregated locally via DuckDB GROUP BY'
  let primaryIsCount = false

  if (chosenCatCol && numericCol) {
    const qCat = quoteIdent(chosenCatCol)
    const qNum = quoteIdent(numericCol.name)
    const catRes = await executeSQL(`
      SELECT
        UPPER(LEFT(TRIM(CAST(${qCat} AS VARCHAR)), 1)) || LOWER(SUBSTRING(TRIM(CAST(${qCat} AS VARCHAR)), 2)) AS cat_label,
        ROUND(SUM(CAST(${qNum} AS DOUBLE)), 2) AS total_val,
        COUNT(*) AS row_cnt
      FROM ${quoted}
      WHERE ${qCat} IS NOT NULL AND TRIM(CAST(${qCat} AS VARCHAR)) != ''
      GROUP BY 1
      ORDER BY total_val DESC
      LIMIT 10
    `)
    primaryTitle = `Total ${prettifyColumn(numericCol.name)} by ${prettifyColumn(chosenCatCol)}`
    primarySubtitle = 'Normalized & aggregated via DuckDB GROUP BY'
    primaryData = catRes.rows.map((r) => ({
      name: String(r.cat_label ?? ''),
      value: Number(r.total_val ?? 0),
      fill: '#0071E3',
      secondaryText: `${Number(r.row_cnt ?? 0).toLocaleString()} rows`,
    }))
  } else if (chosenCatCol) {
    const qCat = quoteIdent(chosenCatCol)
    const catRes = await executeSQL(`
      SELECT
        UPPER(LEFT(TRIM(CAST(${qCat} AS VARCHAR)), 1)) || LOWER(SUBSTRING(TRIM(CAST(${qCat} AS VARCHAR)), 2)) AS cat_label,
        COUNT(*) AS row_cnt
      FROM ${quoted}
      WHERE ${qCat} IS NOT NULL
      GROUP BY 1
      ORDER BY row_cnt DESC
      LIMIT 10
    `)
    primaryTitle = `Rows by ${prettifyColumn(chosenCatCol)}`
    primarySubtitle = 'Aggregated locally via DuckDB GROUP BY'
    primaryIsCount = true
    primaryData = catRes.rows.map((r) => ({
      name: String(r.cat_label ?? ''),
      value: Number(r.row_cnt ?? 0),
      fill: '#0071E3',
    }))
  }

  let secondaryData: AutoChartPoint[] = []
  let secondaryTitle = 'Top Records & Outliers'
  let secondarySubtitle = 'Top 12 values (statistical outliers highlighted in coral)'

  if (numericCol && keyLabelCol) {
    const qNum = quoteIdent(numericCol.name)
    const qKey = quoteIdent(keyLabelCol)
    const topRes = await executeSQL(`
      WITH stats AS (
        SELECT
          AVG(CAST(${qNum} AS DOUBLE)) AS mean_val,
          STDDEV_SAMP(CAST(${qNum} AS DOUBLE)) AS std_val
        FROM ${quoted}
        WHERE ${qNum} IS NOT NULL
      )
      SELECT
        CAST(t.${qKey} AS VARCHAR) AS rec_key,
        ROUND(CAST(t.${qNum} AS DOUBLE), 2) AS rec_val,
        CASE
          WHEN s.std_val IS NOT NULL AND s.std_val > 0
            THEN ROUND((CAST(t.${qNum} AS DOUBLE) - s.mean_val) / s.std_val, 2)
          ELSE 0
        END AS z_score
      FROM ${quoted} t
      CROSS JOIN stats s
      WHERE t.${qNum} IS NOT NULL
      ORDER BY rec_val DESC
      LIMIT 12
    `)

    secondaryTitle = `Top 12 by ${prettifyColumn(numericCol.name)}`
    secondarySubtitle = 'Coral bars indicate |z| ≥ 2.5 statistical outliers'
    secondaryData = topRes.rows.map((r) => {
      const z = Number(r.z_score ?? 0)
      const isOutlier = Math.abs(z) >= 2.5
      return {
        name: String(r.rec_key ?? '').slice(0, 12),
        value: Number(r.rec_val ?? 0),
        fill: isOutlier ? '#D92D20' : '#0071E3',
        secondaryText: isOutlier ? `Outlier (z = +${z.toFixed(1)}σ)` : `z = ${z >= 0 ? '+' : ''}${z.toFixed(1)}σ`,
      }
    })
  }

  return {
    tableName: logicalTableName,
    primaryCard: {
      title: primaryTitle,
      subtitle: primarySubtitle,
      valueLabel: primaryIsCount ? 'Rows' : prettifyColumn(numericCol?.name ?? 'Value'),
      currency: primaryIsCount ? null : currency,
      isCount: primaryIsCount,
      data: primaryData,
    },
    secondaryCard: {
      title: secondaryTitle,
      subtitle: secondarySubtitle,
      valueLabel: prettifyColumn(numericCol?.name ?? 'Value'),
      currency,
      data: secondaryData,
    },
  }
}
