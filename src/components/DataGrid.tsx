import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react'
import {
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Loader2,
  Plus,
  Redo2,
  Terminal,
  Undo2,
  X,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { ColumnMeta } from '../engine/duckdbClient'
import {
  runLocalDeduplicate,
  runLocalReconcile,
  runLocalScrubPII,
  runSimulatedWorkflow,
} from '../runtime/agentRuntime'
import {
  getRecordedEventLog,
  type DiscrepancyFilter,
  type HighlightColor,
  type RowHighlight,
  type WorkspaceTab,
} from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

const TABLE_FEATURES = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'grid', label: 'Data Grid' },
  { id: 'discrepancies', label: 'Discrepancies' },
  { id: 'charts', label: 'Charts' },
  { id: 'recipe', label: 'Recipe' },
]

const DISCREPANCY_FILTERS: Array<{ id: DiscrepancyFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'missing', label: 'Missing' },
  { id: 'variance', label: 'Variance' },
  { id: 'duplicate', label: 'Duplicates' },
  { id: 'outlier', label: 'Outliers' },
]

const COLUMN_LABELS: Record<string, string> = {
  row_id: '#',
  tx_id: 'Transaction',
  order_id: 'Order ID',
  order_date: 'Order Date',
  payout_id: 'Payout ID',
  settlement_date: 'Settlement Date',
  utr_number: 'UTR Number',
  customer_name: 'Customer',
  customer_email: 'Customer Email',
  customer_phone: 'Phone',
  merchant: 'Merchant',
  city: 'City',
  payment_method: 'Method',
  ledger_usd: 'Ledger',
  bank_usd: 'Bank',
  variance_usd: 'Variance',
  amount_inr: 'Amount (INR)',
  settled_amount_inr: 'Settled (INR)',
  gateway_fee_inr: 'Fee (INR)',
  settlement_status: 'Settlement Status',
  left_amount: 'Expected',
  right_amount: 'Settled',
  fee_amount: 'Fee',
  variance_amount: 'Variance',
  reconcile_status: 'Audit Status',
  audit_reason: 'Audit Reason',
  status: 'Status',
}

function formatColumnLabel(col: string): string {
  if (col in COLUMN_LABELS) return COLUMN_LABELS[col]
  return col
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatStatusLabel(value: unknown): string {
  const str = String(value ?? '')
  if (str === 'reconciled' || str === 'MATCHED') return 'Matched'
  if (str === 'fx_variance' || str === 'AMOUNT_VARIANCE') return 'Amount Variance'
  if (str === 'MISSING_IN_PAYOUTS') return 'Missing Payout'
  if (str === 'ORPHAN_IN_PAYOUTS') return 'Orphan Payout'
  if (str === 'DUPLICATE_PAYOUT') return 'Duplicate Payout'
  if (str === 'anomaly_duplicate') return 'Duplicate'
  if (str === 'pending') return 'Pending'
  return str
}

function getRowSurfaceStyle(color?: HighlightColor): string {
  switch (color) {
    case 'green':
      return 'bg-[#ECFDF3] text-[#027A48]'
    case 'amber':
      return 'bg-[#FFFAEB] text-[#B54708]'
    case 'red':
      return 'bg-[#FEF3F2] text-[#B42318]'
    default:
      return 'bg-white text-[#1D1D1F] hover:bg-[#F9F9FB]'
  }
}

function isCurrencyColumn(
  colName: string,
  fallbackCurrency?: 'INR' | 'USD' | null,
): 'usd' | 'inr' | null {
  if (colName.endsWith('_usd')) return 'usd'
  if (colName.endsWith('_inr')) return 'inr'
  if (
    colName === 'left_amount' ||
    colName === 'right_amount' ||
    colName === 'fee_amount' ||
    colName === 'variance_amount'
  ) {
    if (fallbackCurrency === 'INR') return 'inr'
    if (fallbackCurrency === 'USD') return 'usd'
  }
  return null
}

function isNumericDuckType(type: string): boolean {
  return /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT|REAL/i.test(type)
}

function formatMoney(
  value: number | null | undefined,
  currency?: 'INR' | 'USD' | null,
): string {
  if (value === null || value === undefined) return '—'
  const sign = value < 0 ? '-' : ''
  const symbol = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : ''
  return `${sign}${symbol}${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatCellValue(
  column: string,
  value: unknown,
  fallbackCurrency?: 'INR' | 'USD' | null,
): string {
  if (value === null || value === undefined) return '—'
  if (column === 'status' || column === 'reconcile_status') {
    return formatStatusLabel(value)
  }
  const currency = isCurrencyColumn(column, fallbackCurrency)
  if (typeof value === 'number' && currency) {
    return formatMoney(value, currency === 'inr' ? 'INR' : 'USD')
  }
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? value.toLocaleString('en-US')
      : value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  }
  return String(value)
}

function estimateColumnWidth(col: ColumnMeta): number {
  const lower = col.name.toLowerCase()
  if (lower === 'row_id') return 64
  if (lower === 'audit_reason') return 310
  if (lower.includes('email')) return 225
  if (lower.includes('phone') || lower.includes('utr')) return 175
  if (lower.includes('name')) return 165
  if (lower.includes('date')) return 130
  if (lower.includes('status') || lower.includes('method')) return 145
  if (lower.includes('amount') || lower.includes('usd') || lower.includes('fee')) return 142
  return 145
}

interface VirtualizedTableProps {
  tableName: string
  columns: ColumnMeta[]
  rows: Array<Record<string, unknown>>
  rowHighlights: Record<number, RowHighlight>
  showAuditColumn: boolean
  fallbackCurrency: 'INR' | 'USD' | null
  scrollTargetRowIndex: number | null
  scrollTargetToken: number
  onScrollComplete: () => void
}

function VirtualizedTableView({
  tableName,
  columns,
  rows,
  rowHighlights,
  showAuditColumn,
  fallbackCurrency,
  scrollTargetRowIndex,
  scrollTargetToken,
  onScrollComplete,
}: VirtualizedTableProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const [sorting, setSorting] = useState<SortingState>([])

  const columnDefs = useMemo<
    Array<ColumnDef<typeof TABLE_FEATURES, Record<string, unknown>, unknown>>
  >(
    () =>
      columns.map((col) => ({
        id: col.name,
        accessorFn: (row) => row[col.name],
        header: () => formatColumnLabel(col.name),
      })),
    [columns],
  )

  const table = useTable({
    features: TABLE_FEATURES,
    data: rows,
    columns: columnDefs,
    state: { sorting },
    onSortingChange: setSorting,
  })

  const tableRows = table.getRowModel().rows

  // oxlint-disable-next-line react/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 42,
    overscan: 14,
  })

  // Imperatively scroll virtualizer when user clicks "Inspect Row →" from Discrepancies
  useEffect(() => {
    if (!scrollTargetRowIndex || scrollTargetToken === 0 || tableRows.length === 0) {
      return
    }
    const matchedIdx = tableRows.findIndex((r) => {
      const id =
        typeof r.original.row_id === 'number' ? r.original.row_id : r.index + 1
      return id === scrollTargetRowIndex
    })
    const targetIdx =
      matchedIdx >= 0
        ? matchedIdx
        : Math.max(0, Math.min(tableRows.length - 1, scrollTargetRowIndex - 1))

    rowVirtualizer.scrollToIndex(targetIdx, { align: 'center' })
    onScrollComplete()
  }, [
    tableName,
    scrollTargetRowIndex,
    scrollTargetToken,
    tableRows,
    rowVirtualizer,
    onScrollComplete,
  ])

  const virtualItems = rowVirtualizer.getVirtualItems()
  const hasNativeAuditReason = columns.some((c) => c.name === 'audit_reason')
  const renderExtraAuditColumn = showAuditColumn && !hasNativeAuditReason
  const totalWidth =
    columns.reduce((acc, col) => acc + estimateColumnWidth(col), 0) +
    (renderExtraAuditColumn ? 280 : 0)

  return (
    <div
      ref={scrollContainerRef}
      className="flex-1 overflow-auto bg-white"
      style={{ willChange: 'transform' }}
    >
      <div style={{ minWidth: `${totalWidth}px` }} className="relative w-full">
        {/* Sticky Column Header */}
        <div className="sticky top-0 z-10 flex border-b border-black/[0.06] bg-[#F9F9FB]">
          {table.getHeaderGroups().map((headerGroup) =>
            headerGroup.headers.map((header, idx) => {
              const colMeta = columns.find((c) => c.name === header.id)
              const width = colMeta ? estimateColumnWidth(colMeta) : 145
              const isNum = colMeta
                ? isNumericDuckType(colMeta.type) ||
                  isCurrencyColumn(colMeta.name, fallbackCurrency) !== null
                : false
              const sortDir = header.column.getIsSorted()
              const isLast =
                !renderExtraAuditColumn && idx === headerGroup.headers.length - 1

              return (
                <button
                  key={header.id}
                  type="button"
                  onClick={header.column.getToggleSortingHandler()}
                  style={{ width: `${width}px`, flex: `1 0 ${width}px` }}
                  className={[
                    'group flex cursor-pointer flex-col justify-center py-2.5 pl-4 text-left transition hover:bg-black/[0.025]',
                    isLast ? 'pr-6' : 'pr-4',
                    isNum ? 'items-end text-right' : 'items-start text-left',
                  ].join(' ')}
                >
                  <div className="flex items-center gap-1 text-[12px] font-medium text-[#6E6E73] group-hover:text-[#1D1D1F]">
                    <span className="truncate">
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </span>
                    {sortDir === 'asc' && (
                      <ArrowUp className="h-3 w-3 shrink-0 text-[#0071E3]" />
                    )}
                    {sortDir === 'desc' && (
                      <ArrowDown className="h-3 w-3 shrink-0 text-[#0071E3]" />
                    )}
                  </div>
                  {colMeta && (
                    <span className="mt-0.5 font-mono text-[10px] text-[#86868B]">
                      {colMeta.type}
                    </span>
                  )}
                </button>
              )
            }),
          )}

          {renderExtraAuditColumn && (
            <div
              style={{ width: '280px', flex: '1.2 0 280px' }}
              className="flex flex-col justify-center py-2.5 pr-6 pl-4 text-left"
            >
              <span className="text-[12px] font-medium text-[#6E6E73]">Audit Note</span>
              <span className="mt-0.5 font-mono text-[10px] text-[#86868B]">SIGNAL</span>
            </div>
          )}
        </div>

        {/* Virtualized Body Rows */}
        <div
          className="relative w-full"
          style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
        >
          {virtualItems.map((virtualRow) => {
            const row = tableRows[virtualRow.index]
            const original = row.original
            const rowId =
              typeof original.row_id === 'number'
                ? original.row_id
                : row.index + 1
            const highlight = rowHighlights[rowId]
            const cells = row.getAllCells()

            return (
              <div
                key={row.id}
                data-row-id={rowId}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                className={[
                  'flex items-center border-b border-black/[0.05] text-[13px] transition-colors duration-200',
                  getRowSurfaceStyle(highlight?.color),
                ].join(' ')}
              >
                {cells.map((cell, idx) => {
                  const colId = cell.column.id
                  const colMeta = columns.find((c) => c.name === colId)
                  const width = colMeta ? estimateColumnWidth(colMeta) : 145
                  const rawVal = cell.getValue()
                  const isNum =
                    typeof rawVal === 'number' ||
                    (colMeta ? isNumericDuckType(colMeta.type) : false)
                  const isAmt = isCurrencyColumn(colId, fallbackCurrency) !== null
                  const isLast = !renderExtraAuditColumn && idx === cells.length - 1
                  const isMatchedStatus =
                    colId === 'reconcile_status' && String(rawVal) === 'MATCHED'

                  return (
                    <div
                      key={cell.id}
                      style={{ width: `${width}px`, flex: `1 0 ${width}px` }}
                      title={rawVal !== null && rawVal !== undefined ? String(rawVal) : ''}
                      className={[
                        'truncate py-2.5 pl-4',
                        isLast ? 'pr-6' : 'pr-4',
                        isNum ? 'tabular-nums text-right' : 'text-left',
                        isAmt ? 'font-medium' : '',
                        colId === 'row_id' ? 'text-[#86868B]' : '',
                        colId === 'tx_id' || colId === 'order_id' || colId === 'payout_id'
                          ? 'font-medium'
                          : '',
                        isMatchedStatus ? 'font-medium text-[#027A48]' : '',
                      ].join(' ')}
                    >
                      {formatCellValue(colId, rawVal, fallbackCurrency)}
                    </div>
                  )
                })}

                {renderExtraAuditColumn && (
                  <div
                    style={{ width: '280px', flex: '1.2 0 280px' }}
                    className="truncate py-2.5 pr-6 pl-4 text-[12.5px]"
                    title={highlight?.reason ?? ''}
                  >
                    {highlight ? (
                      <span className="font-medium">{highlight.reason}</span>
                    ) : (
                      <span className="text-[#86868B]">—</span>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function DataGrid() {
  const activeTab = useGridStore((s) => s.activeTab)
  const setActiveTab = useGridStore((s) => s.setActiveTab)
  const activeTableName = useGridStore((s) => s.activeTableName)
  const activeSourceMode = useGridStore((s) => s.activeSourceMode)
  const loadedTables = useGridStore((s) => s.loadedTables)
  const activeRowCountsByTable = useGridStore((s) => s.activeRowCountsByTable)
  const profilesByTable = useGridStore((s) => s.profilesByTable)
  const gridColumns = useGridStore((s) => s.gridColumns)
  const gridRows = useGridStore((s) => s.gridRows)
  const totalRowCount = useGridStore((s) => s.totalRowCount)
  const lastQueryMs = useGridStore((s) => s.lastQueryMs)
  const isLoadingFiles = useGridStore((s) => s.isLoadingFiles)
  const tableError = useGridStore((s) => s.tableError)
  const clearTableError = useGridStore((s) => s.clearTableError)
  const rowHighlights = useGridStore((s) => s.rowHighlights)
  const banners = useGridStore((s) => s.banners)
  const dismissBanner = useGridStore((s) => s.dismissBanner)
  const agentLogs = useGridStore((s) => s.agentLogs)
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)
  const snapshotHistory = useGridStore((s) => s.snapshotHistory)
  const historyIndex = useGridStore((s) => s.historyIndex)

  const discrepancies = useGridStore((s) => s.discrepancies)
  const reconciliationSummary = useGridStore((s) => s.reconciliationSummary)
  const anomalySummary = useGridStore((s) => s.anomalySummary)
  const activeDiscrepancyFilter = useGridStore((s) => s.activeDiscrepancyFilter)
  const setActiveDiscrepancyFilter = useGridStore((s) => s.setActiveDiscrepancyFilter)
  const scrollToRowRequest = useGridStore((s) => s.scrollToRowRequest)
  const clearScrollToRowRequest = useGridStore((s) => s.clearScrollToRowRequest)
  const jumpToGridRow = useGridStore((s) => s.jumpToGridRow)
  const recipeSqlSteps = useGridStore((s) => s.recipeSqlSteps)

  const ingestFiles = useGridStore((s) => s.ingestFiles)
  const loadBundledDemoFiles = useGridStore((s) => s.loadBundledDemoFiles)
  const selectTable = useGridStore((s) => s.selectTable)
  const runTransformSnapshot = useGridStore((s) => s.runTransformSnapshot)
  const undo = useGridStore((s) => s.undo)
  const redo = useGridStore((s) => s.redo)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [copiedRecipe, setCopiedRecipe] = useState(false)
  const [recipeMode, setRecipeMode] = useState<'sql' | 'json'>('sql')
  const [sqlBarOpen, setSqlBarOpen] = useState(false)
  const [sqlDraftState, setSqlDraftState] = useState<{
    tableKey: string
    value: string
  }>({ tableKey: '', value: '' })

  const hasAuditHighlights = Object.keys(rowHighlights).length > 0
  const canUndo = activeSourceMode === 'duckdb' && historyIndex > 0
  const canRedo =
    activeSourceMode === 'duckdb' &&
    historyIndex >= 0 &&
    historyIndex < snapshotHistory.length - 1
  const currentSnapshot =
    activeSourceMode === 'duckdb' && historyIndex >= 0
      ? snapshotHistory[historyIndex]
      : null

  const activePhysicalTable =
    activeSourceMode === 'duckdb'
      ? currentSnapshot?.tableName ?? activeTableName
      : ''

  const defaultSqlForActive = activePhysicalTable
    ? `SELECT DISTINCT * FROM "${activePhysicalTable}"`
    : ''
  const sqlDraft =
    sqlDraftState.tableKey === activePhysicalTable
      ? sqlDraftState.value
      : defaultSqlForActive

  const activeProfile =
    activeSourceMode === 'duckdb' && activePhysicalTable
      ? profilesByTable[activePhysicalTable] ?? null
      : null

  const profileSummaryItems = useMemo(() => {
    if (!activeProfile) return []
    const items: string[] = []
    if (activeProfile.piiColumns.length > 0) {
      items.push(
        `${activeProfile.piiColumns.length} PII column${activeProfile.piiColumns.length === 1 ? '' : 's'}`,
      )
    }
    const totalDupIds = activeProfile.duplicateIdColumns.reduce(
      (sum, d) => sum + d.duplicateCount,
      0,
    )
    if (totalDupIds > 0) {
      items.push(`${totalDupIds} duplicate ID${totalDupIds === 1 ? '' : 's'}`)
    } else if (activeProfile.exactDuplicateRows > 0) {
      items.push(`${activeProfile.exactDuplicateRows} duplicate rows`)
    }
    if (activeProfile.mixedDateColumns.length > 0) {
      items.push('mixed dates detected')
    }
    if (activeProfile.whitespaceColumns.length > 0) {
      items.push('whitespace issues')
    }
    return items
  }, [activeProfile])

  // Fallback mock discrepancies for Phase 1 Demo Run
  const mockDiscrepancyRows = useMemo(() => {
    if (activeSourceMode !== 'mock') return []
    return gridRows.filter((row, index) => {
      const id = typeof row.row_id === 'number' ? row.row_id : index + 1
      const hl = rowHighlights[id]
      return hl?.color === 'red' || hl?.color === 'amber'
    })
  }, [activeSourceMode, gridRows, rowHighlights])

  const hasRealDiscrepancyData =
    discrepancies.length > 0 ||
    reconciliationSummary !== null ||
    anomalySummary !== null

  const filteredDiscrepancies = useMemo(() => {
    if (activeDiscrepancyFilter === 'all') return discrepancies
    const targetCategory = activeDiscrepancyFilter.toUpperCase()
    return discrepancies.filter((item) => item.category === targetCategory)
  }, [discrepancies, activeDiscrepancyFilter])

  const discrepancyTabBadge = hasRealDiscrepancyData
    ? discrepancies.length
    : mockDiscrepancyRows.length

  const filterCounts = useMemo(() => {
    const counts: Record<DiscrepancyFilter, number> = {
      all: discrepancies.length,
      missing: 0,
      variance: 0,
      duplicate: 0,
      outlier: 0,
    }
    for (const d of discrepancies) {
      if (d.category === 'MISSING') counts.missing += 1
      else if (d.category === 'VARIANCE') counts.variance += 1
      else if (d.category === 'DUPLICATE') counts.duplicate += 1
      else if (d.category === 'OUTLIER') counts.outlier += 1
    }
    return counts
  }, [discrepancies])

  const chartMeta = useMemo(() => {
    if (gridRows.length === 0) return { label: 'Value', data: [] }

    const hasVarianceUsd = gridColumns.some((c) => c.name === 'variance_usd')
    if (hasVarianceUsd) {
      return {
        label: 'Abs Variance ($)',
        data: gridRows.slice(0, 20).map((row, index) => {
          const id = typeof row.row_id === 'number' ? row.row_id : index + 1
          const variance = Number(row.variance_usd ?? 0)
          const hl = rowHighlights[id]
          return {
            name: String(row.tx_id ?? `Row ${id}`),
            value: Math.abs(variance),
            fill:
              hl?.color === 'red'
                ? '#D92D20'
                : hl?.color === 'amber'
                  ? '#D97706'
                  : '#0071E3',
          }
        }),
      }
    }

    const hasAuditVariance = gridColumns.some((c) => c.name === 'variance_amount')
    if (hasAuditVariance) {
      const flagged = gridRows
        .filter((r) => String(r.reconcile_status ?? '') !== 'MATCHED')
        .slice(0, 16)
      const labelCol =
        gridColumns.find((c) => c.name !== 'row_id' && !isNumericDuckType(c.type)) ??
        gridColumns[1]
      return {
        label: 'Abs Variance',
        data: flagged.map((row, idx) => {
          const status = String(row.reconcile_status ?? '')
          return {
            name: String(row[labelCol?.name ?? 'row_id'] ?? `#${idx + 1}`).slice(0, 12),
            value: Math.abs(Number(row.variance_amount ?? 0)),
            fill: status === 'AMOUNT_VARIANCE' ? '#D97706' : '#D92D20',
          }
        }),
      }
    }

    const numericCol = gridColumns.find(
      (c) =>
        isCurrencyColumn(c.name, reconciliationSummary?.currency) !== null ||
        (isNumericDuckType(c.type) && c.name !== 'row_id'),
    )
    const labelCol =
      gridColumns.find((c) => !isNumericDuckType(c.type)) ?? gridColumns[0]
    if (!numericCol || !labelCol) return { label: 'Value', data: [] }

    return {
      label: formatColumnLabel(numericCol.name),
      data: gridRows.slice(0, 14).map((row, idx) => ({
        name: String(row[labelCol.name] ?? `#${idx + 1}`).slice(0, 12),
        value: Number(row[numericCol.name] ?? 0),
        fill: '#0071E3',
      })),
    }
  }, [gridRows, gridColumns, rowHighlights, reconciliationSummary])

  const recipeSql = useMemo(() => {
    const sqlSnapshots = snapshotHistory.filter((s) => Boolean(s.sql))
    if (sqlSnapshots.length === 0 && recipeSqlSteps.length === 0) {
      return [
        `-- GridPilot Pro Reproducible DuckDB SQL Recipe`,
        `-- Table: ${activeTableName || 'none'}`,
        `-- Run "Mask PII", "Deduplicate", "Reconcile Tables", or "Scan Anomalies" to record steps here.`,
      ].join('\n')
    }

    const header = [
      `-- GridPilot Pro Reproducible DuckDB SQL Recipe`,
      `-- Active Table: ${activeTableName}`,
      `-- Engine: DuckDB-WASM (Zero-Upload Local Execution)`,
      '',
    ]

    const snapBlocks = sqlSnapshots.map((snap, idx) => [
      `-- Snapshot ${idx + 1} (v${snap.version}) · ${snap.timestamp} · ${snap.label}`,
      `CREATE OR REPLACE TABLE "${snap.tableName}" AS (`,
      `  ${snap.sql}`,
      `);`,
      '',
    ])

    const auditBlocks = recipeSqlSteps.map((step, idx) => [
      `-- Audit Query ${idx + 1} · ${step.timestamp} · ${step.label}`,
      step.sql,
      '',
    ])

    return [...header, ...snapBlocks.flat(), ...auditBlocks.flat()].join('\n')
  }, [snapshotHistory, recipeSqlSteps, activeTableName])

  const recipeJson = useMemo(() => {
    const recorded = getRecordedEventLog()
    const toolSteps = agentLogs
      .filter((log) => Boolean(log.toolName))
      .map((log, i) => ({
        step: i + 1,
        agent: log.agent,
        tool: log.toolName,
        status: log.status,
        summary: log.message,
        ...(log.sql ? { sql: log.sql } : {}),
        timestamp: log.timestamp,
      }))

    return JSON.stringify(
      {
        schema: 'gridpilot-recipe/v1',
        tableName: activeTableName || 'none',
        engine: 'duckdb-wasm',
        privacy: { rawRowsUploaded: 0 },
        reconciliationSummary,
        anomalySummary,
        snapshots: snapshotHistory.map((s) => ({
          version: s.version,
          tableName: s.tableName,
          label: s.label,
          sql: s.sql ?? null,
          timestamp: s.timestamp,
        })),
        auditSqlSteps: recipeSqlSteps,
        recordedOpCount: recorded.length,
        steps: toolSteps,
      },
      null,
      2,
    )
  }, [
    agentLogs,
    activeTableName,
    snapshotHistory,
    recipeSqlSteps,
    reconciliationSummary,
    anomalySummary,
  ])

  const latestBanner = banners.length > 0 ? banners[banners.length - 1] : null

  const handleFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? [])
    if (selected.length > 0) {
      void ingestFiles(selected)
    }
    e.target.value = ''
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!isDragging) setIsDragging(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setIsDragging(false)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    const dropped = Array.from(e.dataTransfer.files ?? [])
    if (dropped.length > 0) {
      void ingestFiles(dropped)
    }
  }

  const handleRunSqlSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!sqlDraft.trim() || isLoadingFiles) return
    await runTransformSnapshot(sqlDraft)
  }

  const handleCopyRecipe = async () => {
    try {
      await navigator.clipboard.writeText(recipeMode === 'sql' ? recipeSql : recipeJson)
      setCopiedRecipe(true)
      window.setTimeout(() => setCopiedRecipe(false), 1800)
    } catch {
      // Ignore clipboard restrictions
    }
  }

  const busy = isLoadingFiles || isRunning || isReplaying
  const sourceTablesCount = loadedTables.filter(
    (t) => t.name !== 'reconciliation_audit',
  ).length

  const totalAnomaliesAndDuplicates =
    (reconciliationSummary?.duplicatePayoutCount ?? 0) +
    (anomalySummary?.outlierCount ?? 0) +
    (anomalySummary?.duplicateIdCount ?? 0)

  return (
    <section
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#F5F5F7] p-4 sm:p-6"
    >
      {/* Hidden Multi-File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".csv,.tsv,.xlsx,.xls,.json,.parquet"
        onChange={handleFilePick}
        className="hidden"
      />

      {/* Drag Overlay */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#0071E3] bg-white/90 backdrop-blur-sm sm:inset-6"
          >
            <div className="text-center">
              <p className="text-[16px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                Drop files to load into DuckDB-WASM
              </p>
              <p className="mt-1 text-[13px] text-[#6E6E73]">
                CSV, Excel (.xlsx), JSON, or Parquet • 100% local in-browser
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
        {/* Top Segmented Control + Snapshot Undo/Redo */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-black/[0.05] px-5 py-3.5">
          <div
            role="tablist"
            aria-label="Workspace views"
            className="inline-flex items-center rounded-xl bg-[#E8E8ED]/70 p-1"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id
              const count =
                tab.id === 'discrepancies' && discrepancyTabBadge > 0
                  ? discrepancyTabBadge
                  : null

              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={[
                    'relative flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-colors',
                    isActive ? 'text-[#1D1D1F]' : 'text-[#6E6E73] hover:text-[#1D1D1F]',
                  ].join(' ')}
                >
                  {isActive && (
                    <motion.span
                      layoutId="apple-segmented-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                  {count !== null && (
                    <span className="relative z-10 tabular-nums text-[11.5px] text-[#B54708]">
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            {/* Quiet Undo / Redo Snapshot Controls */}
            {snapshotHistory.length > 1 && activeSourceMode === 'duckdb' && (
              <div className="flex items-center gap-1 rounded-full bg-[#F5F5F7] px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => void undo()}
                  disabled={!canUndo || busy}
                  title={
                    canUndo
                      ? `Undo to v${snapshotHistory[historyIndex - 1]?.version}`
                      : 'Nothing to undo'
                  }
                  aria-label="Undo snapshot"
                  className="cursor-pointer rounded-full p-1 text-[#1D1D1F] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-[11px] tabular-nums text-[#6E6E73]">
                  v{currentSnapshot?.version ?? 0}
                </span>
                <button
                  type="button"
                  onClick={() => void redo()}
                  disabled={!canRedo || busy}
                  title={
                    canRedo
                      ? `Redo to v${snapshotHistory[historyIndex + 1]?.version}`
                      : 'Nothing to redo'
                  }
                  aria-label="Redo snapshot"
                  className="cursor-pointer rounded-full p-1 text-[#1D1D1F] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {activeTableName && loadedTables.length === 0 && (
              <div className="hidden items-center gap-2 text-[12.5px] text-[#86868B] md:flex">
                <span className="font-medium text-[#1D1D1F]">{activeTableName}</span>
                <span>•</span>
                <span className="tabular-nums">{totalRowCount.toLocaleString()} rows</span>
              </div>
            )}
          </div>
        </div>

        {/* Minimal Local Table Switcher Pill Bar */}
        {loadedTables.length > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-black/[0.05] bg-[#F9F9FB]/70 px-5 py-2">
            <div className="flex items-center gap-1.5">
              {loadedTables.map((tbl) => {
                const isSelected =
                  activeSourceMode === 'duckdb' && activeTableName === tbl.name
                const displayCount =
                  activeRowCountsByTable[tbl.name] ?? tbl.rowCount
                return (
                  <button
                    key={tbl.name}
                    type="button"
                    onClick={() => void selectTable(tbl.name)}
                    disabled={busy}
                    className={[
                      'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[12.5px] font-medium transition',
                      isSelected
                        ? 'bg-[#1D1D1F] text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                        : 'bg-white text-[#6E6E73] ring-1 ring-black/[0.06] hover:text-[#1D1D1F]',
                    ].join(' ')}
                  >
                    <span>{tbl.name}</span>
                    <span
                      className={`tabular-nums text-[11.5px] ${
                        isSelected ? 'text-white/75' : 'text-[#86868B]'
                      }`}
                    >
                      ({displayCount.toLocaleString()})
                    </span>
                  </button>
                )
              })}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#0071E3] transition hover:bg-[#0071E3]/8 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add File</span>
              </button>
            </div>

            {currentSnapshot && currentSnapshot.version > 0 && (
              <span className="hidden truncate text-[11.5px] text-[#86868B] xl:inline">
                Snapshot: {currentSnapshot.label}
              </span>
            )}
          </div>
        )}

        {/* Whisper-Quiet Local Profile Summary Strip */}
        <AnimatePresence initial={false}>
          {activeProfile && activeTab === 'grid' && (
            <motion.div
              key={activeProfile.physicalTableName}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="shrink-0 overflow-hidden border-b border-black/[0.05] bg-[#F9F9FB]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2 text-[12.5px] text-[#424245]">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      profileSummaryItems.length > 0 ? 'bg-[#D97706]' : 'bg-[#027A48]'
                    }`}
                  />
                  <span className="truncate">
                    <span className="font-medium text-[#1D1D1F]">Profiler:</span>{' '}
                    {profileSummaryItems.length > 0
                      ? profileSummaryItems.join(' · ')
                      : 'No unmasked PII or duplicates detected'}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  {activeProfile.piiColumns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void runLocalScrubPII()}
                      disabled={busy}
                      className="cursor-pointer text-[12.5px] font-medium text-[#0071E3] transition hover:underline disabled:opacity-45"
                    >
                      Mask PII
                    </button>
                  )}
                  {(activeProfile.duplicateIdColumns.length > 0 ||
                    activeProfile.exactDuplicateRows > 0) && (
                    <button
                      type="button"
                      onClick={() => void runLocalDeduplicate()}
                      disabled={busy}
                      className="cursor-pointer text-[12.5px] font-medium text-[#0071E3] transition hover:underline disabled:opacity-45"
                    >
                      Deduplicate
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quiet Error Notice */}
        <AnimatePresence initial={false}>
          {tableError && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="shrink-0 overflow-hidden border-b border-black/[0.05] bg-[#FEF3F2]"
            >
              <div className="flex items-center justify-between gap-3 px-5 py-2 text-[12.5px] text-[#B42318]">
                <span className="truncate">{tableError}</span>
                <button
                  type="button"
                  onClick={clearTableError}
                  aria-label="Dismiss error"
                  className="shrink-0 cursor-pointer rounded-full p-1 opacity-75 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quiet Single-Line Status Notice from opBus */}
        <AnimatePresence initial={false}>
          {latestBanner && (
            <motion.div
              key={latestBanner.id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="shrink-0 overflow-hidden border-b border-black/[0.05] bg-[#F9F9FB]"
            >
              <div className="flex items-center justify-between gap-3 px-5 py-2 text-[12.5px] text-[#424245]">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={[
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      latestBanner.level === 'success'
                        ? 'bg-[#027A48]'
                        : latestBanner.level === 'warning'
                          ? 'bg-[#B54708]'
                          : latestBanner.level === 'error'
                            ? 'bg-[#B42318]'
                            : 'bg-[#0071E3]',
                    ].join(' ')}
                  />
                  <span className="truncate">{latestBanner.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => dismissBanner(latestBanner.id)}
                  aria-label="Dismiss notice"
                  className="shrink-0 cursor-pointer rounded-full p-1 text-[#86868B] transition hover:bg-black/[0.05] hover:text-[#1D1D1F]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Active View Surface */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeTab === 'grid' && (
            <>
              {gridRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
                  <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F5F5F7] text-[#6E6E73]">
                    {isLoadingFiles ? (
                      <Loader2 className="h-6 w-6 animate-spin text-[#0071E3]" />
                    ) : (
                      <svg
                        width="26"
                        height="26"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="8" y1="13" x2="16" y2="13" />
                        <line x1="8" y1="17" x2="14" y2="17" />
                      </svg>
                    )}
                  </div>

                  <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                    {isLoadingFiles
                      ? 'Loading local files into DuckDB-WASM…'
                      : 'Drop CSV, Excel, or JSON files'}
                  </h2>
                  <p className="mt-2 max-w-md text-[14px] leading-relaxed text-[#6E6E73]">
                    Drop one or multiple files to query locally in DuckDB-WASM. Every byte stays in
                    browser memory with zero cloud upload.
                  </p>

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={busy}
                      className="cursor-pointer rounded-full bg-[#0071E3] px-5 py-2 text-[13.5px] font-medium text-white transition hover:bg-[#0077ED] disabled:opacity-50"
                    >
                      Browse Files
                    </button>

                    <button
                      type="button"
                      onClick={() => void loadBundledDemoFiles()}
                      disabled={busy}
                      className="cursor-pointer rounded-full bg-[#F5F5F7] px-5 py-2 text-[13.5px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0] disabled:opacity-50"
                    >
                      Load Sample Files
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void runSimulatedWorkflow()}
                    disabled={busy}
                    className="mt-4 cursor-pointer text-[12.5px] font-medium text-[#6E6E73] transition hover:text-[#0071E3] disabled:opacity-40"
                  >
                    or run 5-agent Demo Simulation →
                  </button>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">
                  <VirtualizedTableView
                    key={`${activeTableName}_${currentSnapshot?.version ?? 'mock'}`}
                    tableName={activeTableName}
                    columns={gridColumns}
                    rows={gridRows}
                    rowHighlights={rowHighlights}
                    showAuditColumn={hasAuditHighlights}
                    fallbackCurrency={reconciliationSummary?.currency ?? null}
                    scrollTargetRowIndex={
                      scrollToRowRequest?.tableName === activeTableName
                        ? scrollToRowRequest.rowIndex
                        : null
                    }
                    scrollTargetToken={
                      scrollToRowRequest?.tableName === activeTableName
                        ? scrollToRowRequest.token
                        : 0
                    }
                    onScrollComplete={clearScrollToRowRequest}
                  />

                  {/* Toggleable Local SQL Transform Bar */}
                  <AnimatePresence initial={false}>
                    {sqlBarOpen && activeSourceMode === 'duckdb' && (
                      <motion.form
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        onSubmit={(e) => void handleRunSqlSubmit(e)}
                        className="shrink-0 overflow-hidden border-t border-black/[0.06] bg-[#F9F9FB]"
                      >
                        <div className="flex items-center gap-2 px-5 py-2.5">
                          <input
                            type="text"
                            value={sqlDraft}
                            onChange={(e) =>
                              setSqlDraftState({
                                tableKey: activePhysicalTable,
                                value: e.target.value,
                              })
                            }
                            placeholder={defaultSqlForActive}
                            spellCheck={false}
                            className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-1.5 font-mono text-[12px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                          />
                          <button
                            type="submit"
                            disabled={!sqlDraft.trim() || busy}
                            className="shrink-0 cursor-pointer rounded-full bg-[#0071E3] px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#0077ED] disabled:opacity-50"
                          >
                            {isLoadingFiles ? 'Running…' : 'Run Snapshot'}
                          </button>
                        </div>
                      </motion.form>
                    )}
                  </AnimatePresence>

                  {/* Crisp Footer Bar */}
                  <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/[0.05] bg-[#F9F9FB] px-5 py-2 text-[12px] text-[#86868B]">
                    <span className="truncate tabular-nums">
                      {totalRowCount.toLocaleString()} rows • {gridColumns.length} columns
                      {lastQueryMs !== null && activeSourceMode === 'duckdb'
                        ? ` • Loaded locally in ${lastQueryMs} ms (DuckDB-WASM)`
                        : ''}
                    </span>

                    {activeSourceMode === 'duckdb' ? (
                      <button
                        type="button"
                        onClick={() => setSqlBarOpen((prev) => !prev)}
                        className={[
                          'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium transition',
                          sqlBarOpen
                            ? 'bg-[#0071E3]/10 text-[#0071E3]'
                            : 'text-[#6E6E73] hover:bg-black/[0.04] hover:text-[#1D1D1F]',
                        ].join(' ')}
                      >
                        <Terminal className="h-3 w-3" />
                        <span>Test Local SQL</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void loadBundledDemoFiles()}
                        disabled={busy}
                        className="hidden shrink-0 cursor-pointer text-[12px] font-medium text-[#0071E3] hover:underline sm:inline"
                      >
                        Load Sample DuckDB Files
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'discrepancies' && (
            <div className="flex flex-1 flex-col overflow-auto p-6">
              {hasRealDiscrepancyData ? (
                <>
                  {/* Apple-Style 4-Metric KPI Strip */}
                  <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-xl border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <p className="text-[12px] font-medium text-[#6E6E73]">
                        {reconciliationSummary ? 'Match Rate' : 'Rows Scanned'}
                      </p>
                      <p className="mt-1.5 tabular-nums text-[22px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                        {reconciliationSummary
                          ? `${reconciliationSummary.matchRatePct}%`
                          : (anomalySummary?.scannedRows ?? 0).toLocaleString()}
                      </p>
                      <p className="mt-1 tabular-nums text-[12px] text-[#86868B]">
                        {reconciliationSummary
                          ? `${reconciliationSummary.matchedCount.toLocaleString()} of ${reconciliationSummary.totalRows.toLocaleString()} matched`
                          : `${anomalySummary?.columnsScanned.length ?? 0} numeric columns`}
                      </p>
                    </div>

                    <div className="rounded-xl border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <p className="text-[12px] font-medium text-[#6E6E73]">
                        Missing Payouts
                      </p>
                      <p className="mt-1.5 tabular-nums text-[22px] font-semibold tracking-[-0.02em] text-[#B42318]">
                        {reconciliationSummary
                          ? (
                              reconciliationSummary.missingCount +
                              reconciliationSummary.orphanCount
                            ).toLocaleString()
                          : '0'}
                      </p>
                      <p className="mt-1 text-[12px] text-[#86868B]">
                        {reconciliationSummary
                          ? `${reconciliationSummary.missingCount} missing · ${reconciliationSummary.orphanCount} orphan`
                          : 'Run reconciliation'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <p className="text-[12px] font-medium text-[#6E6E73]">
                        Amount Variances
                      </p>
                      <p className="mt-1.5 tabular-nums text-[22px] font-semibold tracking-[-0.02em] text-[#B54708]">
                        {(reconciliationSummary?.varianceCount ?? 0).toLocaleString()}
                      </p>
                      <p className="mt-1 tabular-nums text-[12px] text-[#86868B]">
                        {reconciliationSummary
                          ? `Net ${formatMoney(reconciliationSummary.netVarianceAmount, reconciliationSummary.currency)}`
                          : 'Tolerance ±1.00'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <p className="text-[12px] font-medium text-[#6E6E73]">
                        Anomalies / Duplicates
                      </p>
                      <p className="mt-1.5 tabular-nums text-[22px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                        {totalAnomaliesAndDuplicates.toLocaleString()}
                      </p>
                      <p className="mt-1 tabular-nums text-[12px] text-[#86868B]">
                        {`${anomalySummary?.outlierCount ?? 0} outliers · ${(reconciliationSummary?.duplicatePayoutCount ?? 0) + (anomalySummary?.duplicateIdCount ?? 0)} duplicates`}
                      </p>
                    </div>
                  </div>

                  {/* Quiet Filter Pills */}
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {DISCREPANCY_FILTERS.map((f) => {
                        const active = activeDiscrepancyFilter === f.id
                        const count = filterCounts[f.id]
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setActiveDiscrepancyFilter(f.id)}
                            className={[
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition',
                              active
                                ? 'bg-[#1D1D1F] text-white'
                                : 'bg-[#F5F5F7] text-[#6E6E73] hover:bg-[#EBEBF0] hover:text-[#1D1D1F]',
                            ].join(' ')}
                          >
                            <span>{f.label}</span>
                            <span
                              className={`tabular-nums text-[11.5px] ${
                                active ? 'text-white/75' : 'text-[#86868B]'
                              }`}
                            >
                              {count}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    <span className="tabular-nums text-[12px] text-[#86868B]">
                      Showing {filteredDiscrepancies.length} of {discrepancies.length}
                    </span>
                  </div>

                  {/* Discrepancy Rows */}
                  {filteredDiscrepancies.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl bg-[#F5F5F7]/70 p-8 text-[13.5px] text-[#6E6E73]">
                      No items match this filter.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredDiscrepancies.map((item) => {
                        const isHigh = item.severity === 'high'
                        return (
                          <motion.div
                            key={item.id}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            className="rounded-xl border border-black/[0.06] bg-white p-4 transition hover:border-black/[0.1]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="text-[13.5px] font-semibold text-[#1D1D1F]">
                                  {item.keyLabel}
                                </span>
                                <span
                                  className={[
                                    'rounded-full px-2.5 py-0.5 text-[11.5px] font-medium',
                                    isHigh
                                      ? 'bg-[#FEF3F2] text-[#B42318]'
                                      : 'bg-[#FFFAEB] text-[#B54708]',
                                  ].join(' ')}
                                >
                                  {item.statusLabel}
                                </span>
                                <span className="font-mono text-[11.5px] text-[#86868B]">
                                  {item.tableName} · Row {item.rowIndex}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void jumpToGridRow(item.tableName, item.rowIndex)
                                }
                                className="cursor-pointer text-[12.5px] font-medium text-[#0071E3] transition hover:underline"
                              >
                                Inspect Row →
                              </button>
                            </div>

                            <p className="mt-1.5 text-[13px] leading-relaxed text-[#424245]">
                              {item.reason}
                            </p>

                            <div className="mt-2.5 flex flex-wrap items-center gap-5 tabular-nums text-[12px] text-[#6E6E73]">
                              {item.leftAmount !== null && item.leftAmount !== undefined && (
                                <span>
                                  Expected:{' '}
                                  <strong className="font-medium text-[#1D1D1F]">
                                    {formatMoney(item.leftAmount, item.currency)}
                                  </strong>
                                </span>
                              )}
                              {item.rightAmount !== null && item.rightAmount !== undefined && (
                                <span>
                                  Settled:{' '}
                                  <strong className="font-medium text-[#1D1D1F]">
                                    {formatMoney(item.rightAmount, item.currency)}
                                  </strong>
                                </span>
                              )}
                              {item.variance !== null && item.variance !== undefined && (
                                <span>
                                  Variance:{' '}
                                  <strong
                                    className={`font-semibold ${
                                      isHigh ? 'text-[#B42318]' : 'text-[#B54708]'
                                    }`}
                                  >
                                    {item.variance > 0 ? '+' : ''}
                                    {formatMoney(item.variance, item.currency)}
                                  </strong>
                                </span>
                              )}
                              {item.metricLabel && (
                                <span className="font-mono text-[11.5px] text-[#6E6E73]">
                                  {item.metricLabel}
                                </span>
                              )}
                            </div>
                          </motion.div>
                        )
                      })}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-5 flex items-baseline justify-between">
                    <div>
                      <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                        Reconciliation Discrepancies
                      </h2>
                      <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                        Settlement variances and statistical anomalies surfaced locally
                      </p>
                    </div>
                    <span className="tabular-nums text-[13px] font-medium text-[#6E6E73]">
                      {mockDiscrepancyRows.length} flagged
                    </span>
                  </div>

                  {mockDiscrepancyRows.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-[#F5F5F7]/70 px-6 py-12 text-center">
                      <p className="text-[13.5px] text-[#6E6E73]">
                        No discrepancies flagged yet.
                      </p>
                      {sourceTablesCount >= 2 ? (
                        <button
                          type="button"
                          onClick={() => void runLocalReconcile()}
                          disabled={busy}
                          className="mt-3 cursor-pointer rounded-full bg-[#0071E3] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#0077ED]"
                        >
                          Reconcile Loaded Tables
                        </button>
                      ) : (
                        <p className="mt-1 text-[12.5px] text-[#86868B]">
                          Load two local tables (or Sample Files) and click Reconcile Tables, or
                          run Demo Run.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {mockDiscrepancyRows.map((row, index) => {
                        const id = typeof row.row_id === 'number' ? row.row_id : index + 1
                        const hl = rowHighlights[id]
                        if (!hl) return null
                        const isRed = hl.color === 'red'
                        return (
                          <motion.div
                            key={id}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                            className={[
                              'rounded-xl p-4',
                              isRed
                                ? 'bg-[#FEF3F2] text-[#B42318]'
                                : 'bg-[#FFFAEB] text-[#B54708]',
                            ].join(' ')}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 text-[13.5px]">
                                <span className="font-semibold">
                                  Row {id} · {String(row.tx_id ?? row.order_id ?? '')}
                                </span>
                                <span className="opacity-70">{String(row.merchant ?? '')}</span>
                              </div>
                              <span className="tabular-nums text-[13.5px] font-semibold">
                                {formatCellValue('variance_usd', row.variance_usd)}
                              </span>
                            </div>

                            <p className="mt-1.5 text-[13px] leading-relaxed opacity-90">
                              {hl.reason}
                            </p>

                            <div className="mt-3 flex flex-wrap gap-5 tabular-nums text-[12px] opacity-75">
                              <span>Ledger {formatCellValue('ledger_usd', row.ledger_usd)}</span>
                              <span>Bank {formatCellValue('bank_usd', row.bank_usd)}</span>
                              <span>{String(row.customer_email ?? '—')}</span>
                            </div>
                          </motion.div>
                        )
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'charts' && (
            <div className="flex flex-1 flex-col p-6">
              <div className="mb-5">
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  {activeSourceMode === 'duckdb' && activeTableName
                    ? `${activeTableName} Overview`
                    : 'Settlement Variance'}
                </h2>
                <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                  {chartMeta.label} across top rows
                </p>
              </div>

              {chartMeta.data.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl bg-[#F5F5F7]/70 text-[13.5px] text-[#6E6E73]">
                  Load a local dataset or run Demo Run to view charts.
                </div>
              ) : (
                <div className="min-h-[260px] flex-1 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartMeta.data}
                      margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid vertical={false} stroke="#EBEBF0" strokeDasharray="0" />
                      <XAxis
                        dataKey="name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#86868B', fontSize: 12 }}
                        dy={8}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#86868B', fontSize: 12 }}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(0, 113, 227, 0.04)' }}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid rgba(0, 0, 0, 0.06)',
                          borderRadius: '12px',
                          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.08)',
                          fontSize: '12.5px',
                          color: '#1D1D1F',
                        }}
                      />
                      <Bar
                        dataKey="value"
                        name={chartMeta.label}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      >
                        {chartMeta.data.map((entry, idx) => (
                          <Cell key={`${entry.name}_${idx}`} fill={entry.fill} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {activeTab === 'recipe' && (
            <div className="flex flex-1 flex-col overflow-hidden p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                    Audit Recipe
                  </h2>
                  <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                    Reproducible DuckDB SQL snapshots, reconciliation &amp; audit queries
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg bg-[#E8E8ED]/70 p-0.5 text-[12px] font-medium">
                    <button
                      type="button"
                      onClick={() => setRecipeMode('sql')}
                      className={[
                        'cursor-pointer rounded-md px-2.5 py-1 transition',
                        recipeMode === 'sql'
                          ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]',
                      ].join(' ')}
                    >
                      SQL
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecipeMode('json')}
                      className={[
                        'cursor-pointer rounded-md px-2.5 py-1 transition',
                        recipeMode === 'json'
                          ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]',
                      ].join(' ')}
                    >
                      JSON
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyRecipe()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#F5F5F7] px-3.5 py-1.5 text-[12.5px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0]"
                  >
                    {copiedRecipe ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#027A48]" />
                        <span className="text-[#027A48]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[#6E6E73]" />
                        <span>Copy {recipeMode === 'sql' ? 'SQL' : 'JSON'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <pre className="flex-1 overflow-auto rounded-xl bg-[#F5F5F7] p-5 font-mono text-[12px] leading-relaxed text-[#1D1D1F]">
                {recipeMode === 'sql' ? recipeSql : recipeJson}
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
