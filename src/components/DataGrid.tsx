import {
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
  runLocalScrubPII,
  runSimulatedWorkflow,
} from '../runtime/agentRuntime'
import {
  getRecordedEventLog,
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
  if (str === 'reconciled') return 'Reconciled'
  if (str === 'fx_variance') return 'FX Variance'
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

function isCurrencyColumn(colName: string): 'usd' | 'inr' | null {
  if (colName.endsWith('_usd')) return 'usd'
  if (colName.endsWith('_inr')) return 'inr'
  return null
}

function isNumericDuckType(type: string): boolean {
  return /INT|DOUBLE|FLOAT|DECIMAL|NUMERIC|BIGINT|REAL/i.test(type)
}

function formatCellValue(column: string, value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (column === 'status') return formatStatusLabel(value)
  const currency = isCurrencyColumn(column)
  if (typeof value === 'number' && currency) {
    const sign = value < 0 ? '-' : ''
    const symbol = currency === 'inr' ? '₹' : '$'
    return `${sign}${symbol}${Math.abs(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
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
  if (lower.includes('email')) return 225
  if (lower.includes('phone') || lower.includes('utr')) return 175
  if (lower.includes('name')) return 165
  if (lower.includes('date')) return 130
  if (lower.includes('status') || lower.includes('method')) return 130
  if (lower.includes('amount') || lower.includes('usd') || lower.includes('fee')) return 148
  return 145
}

interface VirtualizedTableProps {
  columns: ColumnMeta[]
  rows: Array<Record<string, unknown>>
  rowHighlights: Record<number, RowHighlight>
  showAuditColumn: boolean
}

function VirtualizedTableView({
  columns,
  rows,
  rowHighlights,
  showAuditColumn,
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

  const virtualItems = rowVirtualizer.getVirtualItems()
  const totalWidth =
    columns.reduce((acc, col) => acc + estimateColumnWidth(col), 0) +
    (showAuditColumn ? 280 : 0)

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
                ? isNumericDuckType(colMeta.type) || isCurrencyColumn(colMeta.name) !== null
                : false
              const sortDir = header.column.getIsSorted()
              const isLast = !showAuditColumn && idx === headerGroup.headers.length - 1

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

          {showAuditColumn && (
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
                  const isAmt = isCurrencyColumn(colId) !== null
                  const isLast = !showAuditColumn && idx === cells.length - 1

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
                      ].join(' ')}
                    >
                      {formatCellValue(colId, rawVal)}
                    </div>
                  )
                })}

                {showAuditColumn && (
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

  // Auto-sync SQL bar default query whenever active table or snapshot changes (no useEffect setState)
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

  const discrepancyRows = useMemo(() => {
    return gridRows.filter((row, index) => {
      const id = typeof row.row_id === 'number' ? row.row_id : index + 1
      const hl = rowHighlights[id]
      return hl?.color === 'red' || hl?.color === 'amber'
    })
  }, [gridRows, rowHighlights])

  const chartMeta = useMemo(() => {
    if (gridRows.length === 0) return { label: 'Value', data: [] }

    const hasVariance = gridColumns.some((c) => c.name === 'variance_usd')
    if (hasVariance) {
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

    const numericCol = gridColumns.find(
      (c) => isCurrencyColumn(c.name) !== null || isNumericDuckType(c.type),
    )
    const labelCol = gridColumns.find((c) => !isNumericDuckType(c.type)) ?? gridColumns[0]
    if (!numericCol || !labelCol) return { label: 'Value', data: [] }

    return {
      label: formatColumnLabel(numericCol.name),
      data: gridRows.slice(0, 14).map((row, idx) => ({
        name: String(row[labelCol.name] ?? `#${idx + 1}`).slice(0, 12),
        value: Number(row[numericCol.name] ?? 0),
        fill: '#0071E3',
      })),
    }
  }, [gridRows, gridColumns, rowHighlights])

  const recipeSql = useMemo(() => {
    const sqlSnapshots = snapshotHistory.filter((s) => Boolean(s.sql))
    if (sqlSnapshots.length === 0) {
      return [
        `-- GridPilot Pro Reproducible DuckDB SQL Recipe`,
        `-- Table: ${activeTableName || 'none'}`,
        `-- Run "Mask PII", "Deduplicate", or a natural-language SQL transform to record steps here.`,
      ].join('\n')
    }

    const header = [
      `-- GridPilot Pro Reproducible DuckDB SQL Recipe`,
      `-- Base Table: ${activeTableName}`,
      `-- Engine: DuckDB-WASM (Zero-Upload Local Execution)`,
      '',
    ]

    const blocks = sqlSnapshots.map((snap, idx) => [
      `-- Step ${idx + 1} (v${snap.version}) · ${snap.timestamp} · ${snap.label}`,
      `CREATE OR REPLACE TABLE "${snap.tableName}" AS (`,
      `  ${snap.sql}`,
      `);`,
      '',
    ])

    return [...header, ...blocks.flat()].join('\n')
  }, [snapshotHistory, activeTableName])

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
        snapshots: snapshotHistory.map((s) => ({
          version: s.version,
          tableName: s.tableName,
          label: s.label,
          sql: s.sql ?? null,
          timestamp: s.timestamp,
        })),
        recordedOpCount: recorded.length,
        steps: toolSteps,
      },
      null,
      2,
    )
  }, [agentLogs, activeTableName, snapshotHistory])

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
                tab.id === 'discrepancies' && discrepancyRows.length > 0
                  ? discrepancyRows.length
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
          {activeProfile && (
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
                    columns={gridColumns}
                    rows={gridRows}
                    rowHighlights={rowHighlights}
                    showAuditColumn={hasAuditHighlights}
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
                  {discrepancyRows.length} flagged
                </span>
              </div>

              {discrepancyRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-[#F5F5F7]/70 px-6 py-12 text-center text-[13.5px] text-[#6E6E73]">
                  No discrepancies flagged yet. Run Demo Run to inspect sample reconciliation
                  findings, or proceed to Phase 4 for live multi-file reconciliation.
                </div>
              ) : (
                <div className="space-y-3">
                  {discrepancyRows.map((row, index) => {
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
                    Reproducible DuckDB SQL snapshots &amp; structured JSON log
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
