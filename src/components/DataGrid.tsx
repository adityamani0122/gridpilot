import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Info,
  Play,
  Table2,
  UploadCloud,
  X,
  XCircle,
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
import { runSimulatedWorkflow } from '../runtime/agentRuntime'
import {
  getRecordedEventLog,
  type HighlightColor,
  type WorkspaceTab,
} from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

const TABS: Array<{ id: WorkspaceTab; label: string; icon: typeof Table2 }> = [
  { id: 'grid', label: 'Data Grid', icon: Table2 },
  { id: 'discrepancies', label: 'Discrepancies', icon: AlertTriangle },
  { id: 'charts', label: 'Charts', icon: BarChart3 },
  { id: 'recipe', label: 'Recipe', icon: FileCode2 },
]

function getRowHighlightClasses(color?: HighlightColor): string {
  switch (color) {
    case 'red':
      return 'bg-rose-500/12 border-l-2 border-l-rose-500 hover:bg-rose-500/18'
    case 'amber':
      return 'bg-amber-500/12 border-l-2 border-l-amber-400 hover:bg-amber-500/18'
    case 'green':
      return 'bg-emerald-500/8 border-l-2 border-l-emerald-500 hover:bg-emerald-500/14'
    default:
      return 'border-l-2 border-l-transparent hover:bg-slate-900/70'
  }
}

function getHighlightBadgeClasses(color: HighlightColor): string {
  switch (color) {
    case 'red':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300'
    case 'amber':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-200'
    case 'green':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
  }
}

function formatCellValue(column: string, value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number' && column.endsWith('_usd')) {
    const sign = value < 0 ? '-' : ''
    return `${sign}$${Math.abs(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }
  return String(value)
}

export function DataGrid() {
  const activeTab = useGridStore((s) => s.activeTab)
  const setActiveTab = useGridStore((s) => s.setActiveTab)
  const mockRows = useGridStore((s) => s.mockRows)
  const mockColumns = useGridStore((s) => s.mockColumns)
  const activeTableName = useGridStore((s) => s.activeTableName)
  const highlightedRows = useGridStore((s) => s.highlightedRows)
  const banners = useGridStore((s) => s.banners)
  const dismissBanner = useGridStore((s) => s.dismissBanner)
  const agentLogs = useGridStore((s) => s.agentLogs)
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)

  const [copiedRecipe, setCopiedRecipe] = useState(false)

  const discrepancyRows = useMemo(() => {
    return mockRows.filter((row, index) => {
      const id = typeof row.row_id === 'number' ? row.row_id : index + 1
      const hl = highlightedRows[id]
      return hl?.color === 'red' || hl?.color === 'amber'
    })
  }, [mockRows, highlightedRows])

  const chartData = useMemo(() => {
    return mockRows.map((row, index) => {
      const id = typeof row.row_id === 'number' ? row.row_id : index + 1
      const variance = Number(row.variance_usd ?? 0)
      const hl = highlightedRows[id]
      return {
        tx: String(row.tx_id ?? `Row ${id}`),
        absVariance: Math.abs(variance),
        variance,
        ledger: Number(row.ledger_usd ?? 0),
        color:
          hl?.color === 'red'
            ? '#f43f5e'
            : hl?.color === 'amber'
              ? '#f59e0b'
              : '#10b981',
      }
    })
  }, [mockRows, highlightedRows])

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
        timestamp: log.timestamp,
      }))

    return JSON.stringify(
      {
        schema: 'gridpilot-recipe/v1',
        tableName: activeTableName || 'none',
        privacy: { rawRowsUploaded: 0, engine: 'duckdb-wasm (phase-2)' },
        recordedOpCount: recorded.length,
        steps: toolSteps,
      },
      null,
      2,
    )
  }, [agentLogs, activeTableName])

  const handleCopyRecipe = async () => {
    try {
      await navigator.clipboard.writeText(recipeJson)
      setCopiedRecipe(true)
      window.setTimeout(() => setCopiedRecipe(false), 1800)
    } catch {
      // Ignore clipboard errors
    }
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#090c12]">
      {/* Tab Navigation Bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#0b0f16] px-4">
        <nav className="flex items-center gap-1" aria-label="Workspace views">
          {TABS.map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            const badgeCount =
              tab.id === 'grid' && mockRows.length > 0
                ? mockRows.length
                : tab.id === 'discrepancies' && discrepancyRows.length > 0
                  ? discrepancyRows.length
                  : null

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'relative flex cursor-pointer items-center gap-2 px-3 py-3 text-xs font-medium transition',
                  isActive ? 'text-slate-100' : 'text-slate-400 hover:text-slate-200',
                ].join(' ')}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {badgeCount !== null && (
                  <span
                    className={[
                      'rounded-full px-1.5 py-0.2 font-mono text-[10px]',
                      tab.id === 'discrepancies'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-300',
                    ].join(' ')}
                  >
                    {badgeCount}
                  </span>
                )}
                {isActive && (
                  <motion.div
                    layoutId="active-workspace-tab"
                    className="absolute right-0 bottom-0 left-0 h-0.5 bg-emerald-400"
                    transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                  />
                )}
              </button>
            )
          })}
        </nav>

        {activeTableName && (
          <div className="hidden items-center gap-2 font-mono text-[11px] text-slate-400 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>table:</span>
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-200">
              {activeTableName}
            </span>
          </div>
        )}
      </div>

      {/* Live Banners emitted via opBus */}
      <AnimatePresence initial={false}>
        {banners.length > 0 && (
          <div className="shrink-0 space-y-1.5 border-b border-slate-800/70 bg-[#0b0f16]/80 px-4 py-2.5">
            {banners.map((banner) => {
              const styles =
                banner.level === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : banner.level === 'warning'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : banner.level === 'error'
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                      : 'border-sky-500/30 bg-sky-500/10 text-sky-200'

              const Icon =
                banner.level === 'success'
                  ? CheckCircle2
                  : banner.level === 'warning'
                    ? AlertTriangle
                    : banner.level === 'error'
                      ? XCircle
                      : Info

              return (
                <motion.div
                  key={banner.id}
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  className={`flex items-center justify-between gap-3 rounded-md border px-3 py-1.5 text-xs ${styles}`}
                >
                  <div className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{banner.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissBanner(banner.id)}
                    aria-label="Dismiss banner"
                    className="cursor-pointer opacity-70 transition hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              )
            })}
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col overflow-hidden p-4">
        {/* Phase 2 Dropzone Banner */}
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-slate-700/80 bg-[#0d121a] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800/90 text-slate-300">
              <UploadCloud className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="text-xs">
              <span className="font-medium text-slate-200">
                Local File Dropzone (CSV, Parquet, XLSX)
              </span>
              <span className="ml-2 text-slate-400">
                DuckDB-WASM ingestion wires in Phase 2 • 100% browser memory
              </span>
            </div>
          </div>

          {mockRows.length === 0 && (
            <button
              type="button"
              onClick={() => void runSimulatedWorkflow()}
              disabled={isRunning || isReplaying}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Load Demo Run</span>
            </button>
          )}
        </div>

        {/* Tab Panel Content */}
        <div className="flex-1 overflow-hidden rounded-lg border border-slate-800/90 bg-[#0c1017]">
          {activeTab === 'grid' && (
            <div className="flex h-full flex-col">
              {mockRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90 text-slate-400">
                    <Table2 className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-200">
                    No Local Table Loaded Yet
                  </h3>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                    Click <strong className="text-slate-200">Demo Run</strong> in the top bar to
                    watch the 5-agent reconciliation pipeline profile data, scrub PII locally,
                    flag FX variances, and highlight duplicate payouts through the typed{' '}
                    <code className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[11px]">
                      opBus
                    </code>
                    .
                  </p>
                </div>
              ) : (
                <div className="flex-1 overflow-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#101621] text-[11px] font-medium tracking-wide text-slate-400 uppercase">
                      <tr>
                        {mockColumns.map((col) => (
                          <th key={col} className="whitespace-nowrap px-3.5 py-2.5 font-mono">
                            {col}
                          </th>
                        ))}
                        <th className="whitespace-nowrap px-3.5 py-2.5">Audit Signal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {mockRows.map((row, idx) => {
                        const rowId = typeof row.row_id === 'number' ? row.row_id : idx + 1
                        const highlight = highlightedRows[rowId]
                        return (
                          <motion.tr
                            key={rowId}
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.25 }}
                            className={`transition-colors ${getRowHighlightClasses(highlight?.color)}`}
                          >
                            {mockColumns.map((col) => {
                              const isNumeric = typeof row[col] === 'number'
                              return (
                                <td
                                  key={col}
                                  className={[
                                    'whitespace-nowrap px-3.5 py-2.5 text-slate-200',
                                    isNumeric ? 'font-mono tabular-nums' : '',
                                    col === 'customer_email' ? 'font-mono text-slate-300' : '',
                                    col === 'variance_usd' && Number(row[col]) !== 0
                                      ? 'font-semibold text-amber-300'
                                      : '',
                                  ].join(' ')}
                                >
                                  {formatCellValue(col, row[col])}
                                </td>
                              )
                            })}
                            <td className="px-3.5 py-2.5">
                              {highlight ? (
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${getHighlightBadgeClasses(highlight.color)}`}
                                >
                                  {highlight.reason}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-600">—</span>
                              )}
                            </td>
                          </motion.tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'discrepancies' && (
            <div className="flex h-full flex-col overflow-auto p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Reconciliation Discrepancies &amp; Outliers
                  </h3>
                  <p className="text-xs text-slate-400">
                    Rows flagged with amber or red highlights by SQL Architect &amp; Auditor agents
                  </p>
                </div>
                <span className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-300">
                  {discrepancyRows.length} flagged
                </span>
              </div>

              {discrepancyRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-800/70 bg-slate-950/40 p-8 text-center text-xs text-slate-400">
                  No discrepancies flagged yet. Run <strong className="mx-1 text-slate-200">Demo Run</strong> or invoke <code className="mx-1 font-mono">reconcile_files</code>.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {discrepancyRows.map((row, index) => {
                    const id = typeof row.row_id === 'number' ? row.row_id : index + 1
                    const hl = highlightedRows[id]
                    if (!hl) return null
                    return (
                      <motion.div
                        key={id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={`rounded-lg border p-3.5 ${
                          hl.color === 'red'
                            ? 'border-rose-500/35 bg-rose-500/8'
                            : 'border-amber-400/35 bg-amber-500/8'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${getHighlightBadgeClasses(hl.color)}`}
                            >
                              Row #{id} • {String(row.tx_id ?? '')}
                            </span>
                            <span className="text-xs font-medium text-slate-200">
                              {String(row.merchant ?? '')}
                            </span>
                          </div>
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-100">
                            Variance: {formatCellValue('variance_usd', row.variance_usd)}
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-slate-300">{hl.reason}</p>
                        <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px] text-slate-400">
                          <span>Ledger: {formatCellValue('ledger_usd', row.ledger_usd)}</span>
                          <span>Bank: {formatCellValue('bank_usd', row.bank_usd)}</span>
                          <span>Customer: {String(row.customer_email ?? '—')}</span>
                        </div>
                      </motion.div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'charts' && (
            <div className="flex h-full flex-col p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Settlement Variance Overview (Phase 1 Preview)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Absolute USD variance per transaction • Auto-Chart generator expands in Phase 5
                  </p>
                </div>
              </div>

              {chartData.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-slate-800/70 bg-slate-950/40 text-xs text-slate-400">
                  Run the Demo workflow to generate live variance visualizations.
                </div>
              ) : (
                <div className="min-h-[260px] flex-1 rounded-lg border border-slate-800/70 bg-[#090d14] p-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 12, right: 16, left: 8, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="tx" stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#e2e8f0',
                        }}
                      />
                      <Bar dataKey="absVariance" name="Abs Variance ($)" radius={[4, 4, 0, 0]}>
                        {chartData.map((entry) => (
                          <Cell key={entry.tx} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {activeTab === 'recipe' && (
            <div className="flex h-full flex-col overflow-hidden p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Reproducible Audit Recipe &amp; OpBus Log
                  </h3>
                  <p className="text-xs text-slate-400">
                    Deterministic transformation trail ready for Replay or Phase 5 SQL export
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyRecipe()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  {copiedRecipe ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                      <span>Copy Recipe JSON</span>
                    </>
                  )}
                </button>
              </div>

              <pre className="flex-1 overflow-auto rounded-lg border border-slate-800 bg-[#080b10] p-4 font-mono text-[11.5px] leading-relaxed text-slate-300">
                {recipeJson}
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
