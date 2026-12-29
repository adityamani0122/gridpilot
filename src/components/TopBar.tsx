import { Loader2 } from 'lucide-react'
import { runSimulatedWorkflow } from '../runtime/agentRuntime'
import { isBYOKConfigured } from '../runtime/llmAdapter'
import { replayLastRun } from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

export function TopBar() {
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)
  const hasReplayLog = useGridStore((s) => s.hasReplayLog)
  const byokConfig = useGridStore((s) => s.byokConfig)
  const loadedTables = useGridStore((s) => s.loadedTables)
  const activeRowCountsByTable = useGridStore((s) => s.activeRowCountsByTable)
  const engineStatus = useGridStore((s) => s.engineStatus)
  const setIsBYOKOpen = useGridStore((s) => s.setIsBYOKOpen)
  const setIsSpecOpen = useGridStore((s) => s.setIsSpecOpen)

  const byokConnected = isBYOKConfigured(byokConfig)
  const totalLoadedRows = loadedTables.reduce(
    (sum, t) => sum + (activeRowCountsByTable[t.name] ?? t.rowCount),
    0,
  )

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-black/[0.06] bg-white/80 px-5 backdrop-blur-xl">
      {/* Left: Minimal Monochrome Mark + Wordmark + Dynamic Privacy Counter */}
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="flex shrink-0 items-center gap-2.5">
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
            className="shrink-0 text-[#1D1D1F]"
          >
            <rect
              x="2.25"
              y="2.25"
              width="15.5"
              height="15.5"
              rx="4"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M2.5 7.5H17.5M8.25 7.5V17.5"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
          <span className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
            GridPilot
          </span>
        </div>

        <span className="hidden h-3.5 w-px shrink-0 bg-black/[0.08] sm:block" />

        <div
          className="hidden items-center gap-2 whitespace-nowrap text-[12.5px] text-[#6E6E73] sm:flex"
          title="Zero-upload local DuckDB-WASM engine: raw table rows stay strictly inside your browser."
        >
          {engineStatus === 'loading' ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#0071E3]" />
          ) : (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
          )}
          <span className="tabular-nums">
            {totalLoadedRows > 0
              ? `Local Engine • ${totalLoadedRows.toLocaleString()} rows • 0 sent to cloud`
              : engineStatus === 'loading'
                ? 'Starting DuckDB-WASM…'
                : 'Local Engine • 0 rows sent'}
          </span>
        </div>
      </div>

      {/* Right: Quiet Ghost Actions + Single Primary Pill CTA */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void replayLastRun()}
          disabled={!hasReplayLog || isRunning || isReplaying}
          title={
            hasReplayLog
              ? 'Deterministically replay the last run with zero LLM API calls'
              : 'Run a workflow first to enable Replay'
          }
          className={[
            'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35',
            isReplaying
              ? 'animate-pulse bg-[#0071E3]/10 text-[#0071E3]'
              : 'text-[#6E6E73] hover:bg-black/[0.04] hover:text-[#1D1D1F]',
          ].join(' ')}
        >
          <span>{isReplaying ? 'Replaying…' : 'Replay'}</span>
        </button>

        <button
          type="button"
          onClick={() => setIsSpecOpen(true)}
          className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium text-[#6E6E73] transition hover:bg-black/[0.04] hover:text-[#1D1D1F]"
        >
          <span>Spec</span>
        </button>

        <button
          type="button"
          onClick={() => setIsBYOKOpen(true)}
          className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium text-[#6E6E73] transition hover:bg-black/[0.04] hover:text-[#1D1D1F]"
        >
          <span>API Key</span>
          {byokConnected && (
            <span
              className="h-1.5 w-1.5 rounded-full bg-[#10B981]"
              aria-label="API Key configured"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => void runSimulatedWorkflow()}
          disabled={isRunning || isReplaying}
          className="ml-1.5 inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0071E3] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#0077ED] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071E3] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{isRunning ? 'Running…' : 'Demo Run'}</span>
        </button>
      </div>
    </header>
  )
}
