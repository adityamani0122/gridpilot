import {
  FileJson2,
  KeyRound,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import { runSimulatedWorkflow } from '../runtime/agentRuntime'
import { isBYOKConfigured } from '../runtime/llmAdapter'
import { replayLastRun } from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

export function TopBar() {
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)
  const hasReplayLog = useGridStore((s) => s.hasReplayLog)
  const specStatus = useGridStore((s) => s.specStatus)
  const byokConfig = useGridStore((s) => s.byokConfig)
  const setIsBYOKOpen = useGridStore((s) => s.setIsBYOKOpen)
  const setIsSpecOpen = useGridStore((s) => s.setIsSpecOpen)

  const byokConnected = isBYOKConfigured(byokConfig)

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#0d1118] px-4">
      {/* Brand + Privacy Shield */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Layers className="h-4 w-4" />
          </div>
          <div className="flex flex-col leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-slate-100">
                GridPilot Pro
              </span>
              <span className="rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-400">
                v1.0
              </span>
            </div>
            <span className="hidden whitespace-nowrap text-[11px] text-slate-500 xl:inline">
              Agentic Data &amp; Reconciliation Workbench
            </span>
          </div>
        </div>

        <div className="hidden h-5 w-px shrink-0 bg-slate-800 lg:block" />

        {/* Prominent Emerald Privacy Shield Badge */}
        <div
          className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300 lg:flex"
          title="Zero-upload local browser architecture: raw customer data stays inside your browser."
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>0 Rows Sent to Cloud • Local Engine</span>
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void runSimulatedWorkflow()}
          disabled={isRunning || isReplaying}
          className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          <span>{isRunning ? 'Running...' : 'Demo Run'}</span>
        </button>

        <button
          type="button"
          onClick={() => void replayLastRun()}
          disabled={!hasReplayLog || isRunning || isReplaying}
          title={
            hasReplayLog
              ? 'Deterministically replay last agent run with zero LLM API calls'
              : 'Run a workflow first to enable zero-API replay'
          }
          className={[
            'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
            isReplaying
              ? 'animate-pulse border-sky-400/70 bg-sky-500/15 text-sky-200'
              : 'border-slate-700/80 bg-slate-900 text-slate-200 hover:border-slate-600 hover:bg-slate-800',
          ].join(' ')}
        >
          <RotateCcw className={`h-3.5 w-3.5 ${isReplaying ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">
            {isReplaying ? 'Replaying...' : 'Replay Last Run'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setIsSpecOpen(true)}
          className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
        >
          <FileJson2 className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden md:inline">Agent Spec</span>
          <span
            className={[
              'h-1.5 w-1.5 rounded-full',
              specStatus === 'loaded'
                ? 'bg-emerald-400'
                : specStatus === 'error'
                  ? 'bg-rose-400'
                  : 'bg-amber-400',
            ].join(' ')}
          />
        </button>

        <button
          type="button"
          onClick={() => setIsBYOKOpen(true)}
          className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
        >
          <KeyRound className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden sm:inline">API Key (BYOK)</span>
          <span
            className={[
              'h-2 w-2 rounded-full',
              byokConnected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-slate-600',
            ].join(' ')}
          />
        </button>
      </div>
    </header>
  )
}
