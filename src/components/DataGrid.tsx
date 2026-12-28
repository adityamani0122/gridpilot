import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Copy, X } from 'lucide-react'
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

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'grid', label: 'Data Grid' },
  { id: 'discrepancies', label: 'Discrepancies' },
  { id: 'charts', label: 'Charts' },
  { id: 'recipe', label: 'Recipe' },
]

const COLUMN_LABELS: Record<string, string> = {
  row_id: '#',
  tx_id: 'Transaction',
  customer_email: 'Customer Email',
  merchant: 'Merchant',
  ledger_usd: 'Ledger',
  bank_usd: 'Bank',
  variance_usd: 'Variance',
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

function formatCellValue(column: string, value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (column === 'status') return formatStatusLabel(value)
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
        fill:
          hl?.color === 'red'
            ? '#D92D20'
            : hl?.color === 'amber'
              ? '#D97706'
              : '#0071E3',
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

  const latestBanner = banners.length > 0 ? banners[banners.length - 1] : null

  const handleCopyRecipe = async () => {
    try {
      await navigator.clipboard.writeText(recipeJson)
      setCopiedRecipe(true)
      window.setTimeout(() => setCopiedRecipe(false), 1800)
    } catch {
      // Ignore clipboard restrictions
    }
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#F5F5F7] p-4 sm:p-6">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
        {/* Top Segmented Control Header */}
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

          <div className="hidden items-center gap-2 text-[12.5px] text-[#86868B] md:flex">
            {activeTableName ? (
              <>
                <span className="font-medium text-[#1D1D1F]">{activeTableName}</span>
                <span>•</span>
                <span className="tabular-nums">{mockRows.length} rows</span>
              </>
            ) : (
              <span>Ready for local data</span>
            )}
          </div>
        </div>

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
              {mockRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
                  <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F5F5F7] text-[#6E6E73]">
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
                  </div>

                  <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                    Drop a spreadsheet or CSV to begin
                  </h2>
                  <p className="mt-2 max-w-md text-[14px] leading-relaxed text-[#6E6E73]">
                    DuckDB-WASM local file ingestion activates in Phase 2. Every calculation runs
                    locally in browser memory with zero rows uploaded.
                  </p>

                  <div className="mt-6 flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => void runSimulatedWorkflow()}
                      disabled={isRunning || isReplaying}
                      className="cursor-pointer rounded-full bg-[#0071E3] px-5 py-2 text-[13.5px] font-medium text-white transition hover:bg-[#0077ED] disabled:opacity-50"
                    >
                      Run Interactive Demo
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead className="sticky top-0 z-10 border-b border-black/[0.06] bg-[#F9F9FB]">
                        <tr>
                          {mockColumns.map((col) => {
                            const isAmount = col.endsWith('_usd')
                            return (
                              <th
                                key={col}
                                className={[
                                  'whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[#6E6E73]',
                                  isAmount ? 'text-right' : 'text-left',
                                ].join(' ')}
                              >
                                {formatColumnLabel(col)}
                              </th>
                            )
                          })}
                          <th className="whitespace-nowrap px-4 py-3 text-[12px] font-medium text-[#6E6E73]">
                            Audit Note
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05]">
                        {mockRows.map((row, idx) => {
                          const rowId = typeof row.row_id === 'number' ? row.row_id : idx + 1
                          const highlight = highlightedRows[rowId]
                          return (
                            <motion.tr
                              key={rowId}
                              layout
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                              className={`transition-colors duration-300 ${getRowSurfaceStyle(highlight?.color)}`}
                            >
                              {mockColumns.map((col) => {
                                const isNumeric = typeof row[col] === 'number'
                                const isAmount = col.endsWith('_usd')
                                return (
                                  <td
                                    key={col}
                                    className={[
                                      'whitespace-nowrap px-4 py-3',
                                      isNumeric ? 'tabular-nums' : '',
                                      isAmount ? 'text-right font-medium' : '',
                                      col === 'row_id' ? 'text-[#86868B]' : '',
                                      col === 'tx_id' ? 'font-medium' : '',
                                    ].join(' ')}
                                  >
                                    {formatCellValue(col, row[col])}
                                  </td>
                                )
                              })}
                              <td className="px-4 py-3 text-[12.5px]">
                                {highlight ? (
                                  <span className="font-medium">{highlight.reason}</span>
                                ) : (
                                  <span className="text-[#86868B]">—</span>
                                )}
                              </td>
                            </motion.tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Subtle Bottom Bar */}
                  <div className="flex shrink-0 items-center justify-between border-t border-black/[0.05] bg-[#F9F9FB] px-5 py-2 text-[12px] text-[#86868B]">
                    <span className="tabular-nums">
                      {mockRows.length} rows • {mockColumns.length} columns
                    </span>
                    <span className="hidden sm:inline">
                      Drop CSV, Parquet, or XLSX files in Phase 2
                    </span>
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
                  findings.
                </div>
              ) : (
                <div className="space-y-3">
                  {discrepancyRows.map((row, index) => {
                    const id = typeof row.row_id === 'number' ? row.row_id : index + 1
                    const hl = highlightedRows[id]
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
                              Row {id} · {String(row.tx_id ?? '')}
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
                  Settlement Variance
                </h2>
                <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                  Absolute USD variance by transaction
                </p>
              </div>

              {chartData.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl bg-[#F5F5F7]/70 text-[13.5px] text-[#6E6E73]">
                  Run Demo Run to generate live variance charts.
                </div>
              ) : (
                <div className="min-h-[260px] flex-1 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartData}
                      margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid
                        vertical={false}
                        stroke="#EBEBF0"
                        strokeDasharray="0"
                      />
                      <XAxis
                        dataKey="tx"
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
                        dataKey="absVariance"
                        name="Abs Variance ($)"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      >
                        {chartData.map((entry) => (
                          <Cell key={entry.tx} fill={entry.fill} />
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
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                    Audit Recipe
                  </h2>
                  <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                    Deterministic transformation log for zero-API replay and export
                  </p>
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
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
              </div>

              <pre className="flex-1 overflow-auto rounded-xl bg-[#F5F5F7] p-5 font-mono text-[12px] leading-relaxed text-[#1D1D1F]">
                {recipeJson}
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
