import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUp, PanelRightClose, PanelRightOpen } from 'lucide-react'
import {
  runLocalAnomalyAudit,
  runLocalDeduplicate,
  runLocalProfile,
  runLocalReconcile,
  runLocalScrubPII,
  runSimulatedWorkflow,
  runUserInstruction,
} from '../runtime/agentRuntime'
import { PROVIDER_PRESETS, isBYOKConfigured } from '../runtime/llmAdapter'
import type { AgentLogStatus, AgentRole } from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

const AGENT_NAMES: Record<AgentRole, string> = {
  orchestrator: 'Orchestrator',
  profiler: 'Profiler',
  sql_architect: 'SQL Architect',
  auditor: 'Auditor',
  visualizer: 'Visualizer',
  a2a: 'Inbound A2A',
  system: 'System',
}

function getStatusDotClass(status: AgentLogStatus): string {
  switch (status) {
    case 'running':
      return 'bg-[#0071E3] animate-pulse'
    case 'success':
      return 'bg-[#10B981]'
    case 'warning':
      return 'bg-[#D97706]'
    case 'error':
      return 'bg-[#DC2626]'
    case 'info':
      return 'bg-[#0071E3]'
  }
}

const STARTER_PROMPTS = [
  'Reconcile orders and payouts to find mismatches',
  'Scan for statistical outliers and duplicate IDs',
  'Standardize mixed dates & trim spaces',
]

export function AgentConsole() {
  const agentLogs = useGridStore((s) => s.agentLogs)
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)
  const isLoadingFiles = useGridStore((s) => s.isLoadingFiles)
  const activeSourceMode = useGridStore((s) => s.activeSourceMode)
  const loadedTables = useGridStore((s) => s.loadedTables)
  const byokConfig = useGridStore((s) => s.byokConfig)
  const clearLogs = useGridStore((s) => s.clearLogs)
  const setIsBYOKOpen = useGridStore((s) => s.setIsBYOKOpen)

  const [prompt, setPrompt] = useState('')
  const [collapsed, setCollapsed] = useState(false)
  const [expandedSqlIds, setExpandedSqlIds] = useState<Record<string, boolean>>({})
  const feedEndRef = useRef<HTMLDivElement | null>(null)
  const byokReady = isBYOKConfigured(byokConfig)
  const busy = isRunning || isReplaying || isLoadingFiles
  const hasLocalTable = activeSourceMode === 'duckdb'
  const sourceTableCount = loadedTables.filter(
    (t) => t.name !== 'reconciliation_audit',
  ).length
  const canReconcile = sourceTableCount >= 2

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [agentLogs.length])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!prompt.trim() || busy) return
    const text = prompt
    setPrompt('')
    await runUserInstruction(text)
  }

  const toggleSqlVisibility = (id: string) => {
    setExpandedSqlIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  if (collapsed) {
    return (
      <aside className="hidden shrink-0 flex-col items-center border-l border-black/[0.06] bg-white py-3 lg:flex lg:w-12">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand Assistant panel"
          title="Expand Assistant"
          className="cursor-pointer rounded-lg p-2 text-[#6E6E73] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>
      </aside>
    )
  }

  return (
    <aside className="flex h-[320px] w-full shrink-0 flex-col border-t border-black/[0.06] bg-white lg:h-auto lg:w-[340px] lg:border-t-0 lg:border-l">
      {/* Clean Editorial Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-black/[0.05] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <h2 className="text-[14px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
            Assistant
          </h2>
          {(isRunning || isReplaying) && (
            <span className="flex items-center gap-1.5 text-[12px] text-[#0071E3]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0071E3]" />
              <span>{isReplaying ? 'Replaying' : 'Working'}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {agentLogs.length > 0 && (
            <button
              type="button"
              onClick={clearLogs}
              disabled={busy}
              className="cursor-pointer rounded-full px-2.5 py-1 text-[12px] font-medium text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F] disabled:opacity-40"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Collapse Assistant panel"
            title="Collapse Assistant"
            className="hidden cursor-pointer rounded-lg p-1.5 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F] lg:inline-flex"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Vertical Activity Timeline */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        {agentLogs.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-6">
            <div className="space-y-2 pt-2">
              <p className="text-[14px] font-medium tracking-[-0.01em] text-[#1D1D1F]">
                Local multi-agent timeline
              </p>
              <p className="text-[13px] leading-relaxed text-[#6E6E73]">
                Profile schemas, scrub PII, reconcile tables, and audit statistical outliers
                locally inside DuckDB-WASM.
              </p>
              <button
                type="button"
                onClick={() => void runSimulatedWorkflow()}
                className="mt-1 inline-flex cursor-pointer text-[13px] font-medium text-[#0071E3] transition hover:underline"
              >
                Run 5-step demo simulation →
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-[11.5px] font-medium text-[#86868B]">Suggestions</p>
              <div className="space-y-1.5">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setPrompt(item)}
                    className="block w-full cursor-pointer rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 text-left text-[12.5px] leading-snug text-[#1D1D1F] transition hover:bg-[#EBEBF0]"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="relative space-y-5 before:absolute before:top-2 before:bottom-2 before:left-[3px] before:w-px before:bg-black/[0.07]">
            <AnimatePresence initial={false}>
              {agentLogs.map((entry) => {
                const isSqlExpanded = Boolean(expandedSqlIds[entry.id])
                return (
                  <motion.div
                    key={entry.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                    className="relative pl-5"
                  >
                    <span
                      className={`absolute top-[6px] left-0 h-[7px] w-[7px] rounded-full ring-4 ring-white ${getStatusDotClass(entry.status)}`}
                    />

                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                        <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                          {AGENT_NAMES[entry.agent]}
                        </span>
                        {entry.toolName && (
                          <span className="font-mono text-[11px] text-[#86868B]">
                            {entry.toolName}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 tabular-nums text-[11px] text-[#86868B]">
                        {entry.timestamp}
                      </span>
                    </div>

                    <p className="mt-1 text-[13px] leading-[1.55] text-[#424245]">
                      {entry.message}
                    </p>

                    {entry.sql && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSqlVisibility(entry.id)}
                          className="cursor-pointer text-[12px] font-medium text-[#0071E3] transition hover:underline"
                        >
                          {isSqlExpanded ? 'Hide SQL' : 'View SQL'}
                        </button>

                        <AnimatePresence initial={false}>
                          {isSqlExpanded && (
                            <motion.pre
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              className="mt-2 overflow-x-auto rounded-lg bg-[#F5F5F7] p-3 font-mono text-[11px] leading-relaxed text-[#1D1D1F]"
                            >
                              {entry.sql}
                            </motion.pre>
                          )}
                        </AnimatePresence>
                      </div>
                    )}
                  </motion.div>
                )
              })}
            </AnimatePresence>
          </div>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Bottom Quick-Action Pills (when local DuckDB table is active) + Floating Prompt Bar */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="shrink-0 border-t border-black/[0.05] bg-white px-4 pt-3 pb-4"
      >
        {hasLocalTable && (
          <div className="mb-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void runLocalProfile()}
                disabled={busy}
                className="cursor-pointer rounded-full bg-[#F5F5F7] px-3 py-1 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0] disabled:opacity-45"
              >
                Profile Table
              </button>
              <button
                type="button"
                onClick={() => void runLocalScrubPII()}
                disabled={busy}
                className="cursor-pointer rounded-full bg-[#F5F5F7] px-3 py-1 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0] disabled:opacity-45"
              >
                Mask PII
              </button>
              <button
                type="button"
                onClick={() => void runLocalDeduplicate()}
                disabled={busy}
                className="cursor-pointer rounded-full bg-[#F5F5F7] px-3 py-1 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0] disabled:opacity-45"
              >
                Deduplicate
              </button>
              <button
                type="button"
                onClick={() => void runLocalAnomalyAudit()}
                disabled={busy}
                className="cursor-pointer rounded-full bg-[#F5F5F7] px-3 py-1 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-[#EBEBF0] disabled:opacity-45"
              >
                Scan Anomalies
              </button>
              {canReconcile && (
                <button
                  type="button"
                  onClick={() => void runLocalReconcile()}
                  disabled={busy}
                  className="cursor-pointer rounded-full bg-[#0071E3]/10 px-3 py-1 text-[12px] font-medium text-[#0071E3] transition hover:bg-[#0071E3]/16 disabled:opacity-45"
                >
                  Reconcile Tables
                </button>
              )}
            </div>

            {prompt.length === 0 && (
              <button
                type="button"
                onClick={() => setPrompt('Standardize mixed dates & trim spaces')}
                className="block cursor-pointer truncate text-left text-[11.5px] text-[#86868B] transition hover:text-[#0071E3]"
              >
                Try: &ldquo;Standardize mixed dates &amp; trim spaces&rdquo;
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 rounded-2xl border border-black/[0.06] bg-[#F5F5F7] py-1.5 pr-1.5 pl-3.5 transition focus-within:border-[#0071E3]/40 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#0071E3]/20">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={busy}
            placeholder={
              hasLocalTable
                ? byokReady
                  ? 'Describe a SQL transform or audit…'
                  : 'Ask to reconcile, audit anomalies, or connect key…'
                : 'Ask GridPilot…'
            }
            className="w-full bg-transparent text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!prompt.trim() || busy}
            aria-label="Send instruction"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#0071E3] text-white transition hover:bg-[#0077ED] disabled:cursor-not-allowed disabled:bg-[#D2D2D7] disabled:text-white"
          >
            <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between px-1 text-[11.5px] text-[#86868B]">
          {byokReady ? (
            <span className="flex items-center gap-1.5 truncate">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
              <span className="truncate">
                {PROVIDER_PRESETS[byokConfig.provider].shortLabel} · {byokConfig.model}
              </span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setIsBYOKOpen(true)}
              className="cursor-pointer text-[#6E6E73] transition hover:text-[#0071E3]"
            >
              Connect API key for NL SQL
            </button>
          )}
          <span>Schema only</span>
        </div>
      </form>
    </aside>
  )
}
