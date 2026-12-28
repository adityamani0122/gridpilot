import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  CheckCircle2,
  Info,
  KeyRound,
  Loader2,
  Radio,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react'
import { runSimulatedWorkflow, runUserInstruction } from '../runtime/agentRuntime'
import { PROVIDER_PRESETS, isBYOKConfigured } from '../runtime/llmAdapter'
import type { AgentLogStatus, AgentRole } from '../runtime/opBus'
import { useGridStore } from '../store/useGridStore'

const AGENT_META: Record<AgentRole, { label: string; pillClass: string }> = {
  orchestrator: {
    label: 'Orchestrator',
    pillClass: 'border-indigo-500/35 bg-indigo-500/12 text-indigo-300',
  },
  profiler: {
    label: 'Profiler',
    pillClass: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300',
  },
  sql_architect: {
    label: 'SQL Architect',
    pillClass: 'border-sky-500/35 bg-sky-500/12 text-sky-300',
  },
  auditor: {
    label: 'Auditor',
    pillClass: 'border-rose-500/35 bg-rose-500/12 text-rose-300',
  },
  visualizer: {
    label: 'Visualizer',
    pillClass: 'border-violet-500/35 bg-violet-500/12 text-violet-300',
  },
  a2a: {
    label: 'Inbound A2A',
    pillClass: 'border-amber-500/35 bg-amber-500/12 text-amber-300',
  },
  system: {
    label: 'System',
    pillClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
  },
}

function StatusIcon({ status }: { status: AgentLogStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
    case 'success':
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
    case 'warning':
      return <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
    case 'error':
      return <XCircle className="h-3.5 w-3.5 text-rose-400" />
    case 'info':
      return <Info className="h-3.5 w-3.5 text-sky-400" />
  }
}

const STARTER_PROMPTS = [
  'Profile the dataset and scrub customer PII locally',
  'Reconcile ledger vs bank settlements and flag outliers',
  'Export a reproducible SQL/JSON audit recipe',
]

export function AgentConsole() {
  const agentLogs = useGridStore((s) => s.agentLogs)
  const isRunning = useGridStore((s) => s.isRunning)
  const isReplaying = useGridStore((s) => s.isReplaying)
  const byokConfig = useGridStore((s) => s.byokConfig)
  const clearLogs = useGridStore((s) => s.clearLogs)
  const setIsBYOKOpen = useGridStore((s) => s.setIsBYOKOpen)

  const [prompt, setPrompt] = useState('')
  const feedEndRef = useRef<HTMLDivElement | null>(null)
  const byokReady = isBYOKConfigured(byokConfig)

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [agentLogs.length])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!prompt.trim() || isRunning || isReplaying) return
    const text = prompt
    setPrompt('')
    await runUserInstruction(text)
  }

  return (
    <aside className="flex h-[340px] w-full shrink-0 flex-col border-t border-slate-800/80 bg-[#0c1017] lg:h-auto lg:w-[390px] lg:border-t-0 lg:border-l">
      {/* Console Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#0d121a] px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-semibold tracking-wide text-slate-100 uppercase">
            Agent Console
          </h2>
          <span
            className={[
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium',
              isReplaying
                ? 'bg-sky-500/15 text-sky-300'
                : isRunning
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-slate-800/90 text-slate-400',
            ].join(' ')}
          >
            <Radio className={`h-2.5 w-2.5 ${isRunning || isReplaying ? 'animate-pulse' : ''}`} />
            {isReplaying ? 'Replaying' : isRunning ? 'Active' : 'Idle'}
          </span>
        </div>

        <button
          type="button"
          onClick={clearLogs}
          disabled={agentLogs.length === 0 || isRunning || isReplaying}
          title="Clear console logs"
          className="cursor-pointer rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Log Feed */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {agentLogs.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-4 py-2">
            <div className="rounded-lg border border-slate-800/80 bg-[#0a0e15] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                <span>Multi-Agent OpBus Stream</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Every agent step, tool call, and inbound A2A request appears here as a typed,
                replayable operation.
              </p>

              <div className="mt-3 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void runSimulatedWorkflow()}
                  className="cursor-pointer rounded-md bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/25"
                >
                  Run 5-Step Demo Simulation
                </button>
                {!byokReady && (
                  <button
                    type="button"
                    onClick={() => setIsBYOKOpen(true)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>Connect BYOK</span>
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                Sample Instructions
              </div>
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setPrompt(item)}
                  className="block w-full cursor-pointer rounded-md border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-left text-xs text-slate-300 transition hover:border-slate-700 hover:bg-slate-900"
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {agentLogs.map((entry) => {
              const meta = AGENT_META[entry.agent]
              return (
                <motion.div
                  key={entry.id}
                  initial={{ opacity: 0, y: 10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.2 }}
                  className="rounded-lg border border-slate-800/90 bg-[#10151f] p-3 shadow-sm"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${meta.pillClass}`}
                      >
                        {meta.label}
                      </span>
                      {entry.toolName && (
                        <span className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          <Wrench className="h-2.5 w-2.5 text-slate-400" />
                          {entry.toolName}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <StatusIcon status={entry.status} />
                      <span className="font-mono text-[10px] text-slate-500">
                        {entry.timestamp}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-300">{entry.message}</p>
                </motion.div>
              )
            })}
          </AnimatePresence>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Bottom Prompt Bar */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="shrink-0 border-t border-slate-800/80 bg-[#0a0d13] p-3"
      >
        <div className="mb-2 flex items-center justify-between text-[11px]">
          {byokReady ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span className="truncate font-mono">
                {PROVIDER_PRESETS[byokConfig.provider].shortLabel} • {byokConfig.model}
              </span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setIsBYOKOpen(true)}
              className="cursor-pointer text-slate-400 underline decoration-slate-700 underline-offset-2 transition hover:text-emerald-300"
            >
              Add BYOK key for live LLM calls
            </button>
          )}
          <span className="font-mono text-[10px] text-slate-500">metadata-only</span>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 focus-within:border-emerald-500/70">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={isRunning || isReplaying}
            placeholder={
              byokReady
                ? 'Ask GridPilot agents to profile, scrub, or reconcile...'
                : 'Enter an instruction (or click Demo Run)...'
            }
            className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!prompt.trim() || isRunning || isReplaying}
            aria-label="Send agent instruction"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </aside>
  )
}
