import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  Copy,
  FileJson2,
  Globe,
  Link2,
  MessageSquareCode,
  Radio,
  Send,
  X,
} from 'lucide-react'
import { useGridStore } from '../store/useGridStore'

function JsonLine({ line }: { line: string }) {
  const keyMatch = /^(\s*)"([^"]+)":(.*)$/.exec(line)
  if (!keyMatch) {
    return <span className="text-slate-400">{line}</span>
  }
  const [, indent, key, rest] = keyMatch
  const trimmed = rest.trim()

  let valueClass = 'text-slate-300'
  if (trimmed.startsWith('"')) valueClass = 'text-emerald-300'
  else if (trimmed.startsWith('true') || trimmed.startsWith('false')) valueClass = 'text-amber-300'
  else if (/^-?\d/.test(trimmed)) valueClass = 'text-sky-300'

  return (
    <>
      <span>{indent}</span>
      <span className="text-indigo-300">&quot;{key}&quot;</span>
      <span className="text-slate-500">:</span>
      <span className={valueClass}>{rest}</span>
    </>
  )
}

export function SpecInspector() {
  const isOpen = useGridStore((s) => s.isSpecOpen)
  const setIsOpen = useGridStore((s) => s.setIsSpecOpen)
  const spec = useGridStore((s) => s.spec)
  const specStatus = useGridStore((s) => s.specStatus)
  const specError = useGridStore((s) => s.specError)
  const a2aStatus = useGridStore((s) => s.a2aStatus)

  const [copied, setCopied] = useState(false)

  const formattedJson = useMemo(() => {
    if (!spec) return ''
    return JSON.stringify(spec, null, 2)
  }, [spec])

  const jsonLines = useMemo(() => formattedJson.split('\n'), [formattedJson])

  const handleCopy = async () => {
    if (!formattedJson) return
    try {
      await navigator.clipboard.writeText(formattedJson)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  const handleTestPostMessage = () => {
    window.postMessage(
      {
        type: 'GRIDPILOT_INVOKE',
        tool: 'profile_data',
        args: { tableName: 'stripe_vs_ledger_q4', detectPii: true },
        requestId: `self-test-${Date.now()}`,
      },
      window.location.origin,
    )
    setIsOpen(false)
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18 }}
            className="relative z-10 flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#0d1118] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                  <FileJson2 className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Open Agentic Web Manifest
                    </h2>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                      /.well-known/agent-network.json
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Live fetched capability manifest &amp; inbound A2A transport status
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close Agent Spec Inspector"
                className="cursor-pointer rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Live Inbound A2A Status Strip */}
            <div className="grid grid-cols-1 gap-2 border-b border-slate-800/80 bg-[#0a0d13] px-5 py-3 sm:grid-cols-3">
              <div className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Globe className="h-3.5 w-3.5 text-indigo-400" />
                  <span>WebMCP</span>
                </div>
                <span
                  className={[
                    'rounded-full px-2 py-0.5 font-mono text-[10px] font-medium',
                    a2aStatus.webmcp === 'active'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400',
                  ].join(' ')}
                >
                  {a2aStatus.webmcp === 'active'
                    ? `Active (${a2aStatus.registeredTools})`
                    : 'Not in Browser'}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Link2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Deep-Link</span>
                </div>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                  {a2aStatus.deeplink === 'active' ? 'Listening (#task=)' : 'Init'}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <MessageSquareCode className="h-3.5 w-3.5 text-sky-400" />
                  <span>PostMessage</span>
                </div>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                  {a2aStatus.postMessage === 'active' ? 'Listening' : 'Init'}
                </span>
              </div>
            </div>

            {/* Summary badges */}
            {spec && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/70 px-5 py-2.5 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-slate-300">
                  <Radio className="h-3 w-3 text-emerald-400" />
                  {spec.network}@{spec.version}
                </span>
                <span>•</span>
                <span>{Object.keys(spec.agents).length} Agents</span>
                <span>•</span>
                <span>{spec.tools.length} JSON-Schema Tools</span>
                <span>•</span>
                <span>{spec.byok.providers.length} BYOK Providers</span>
              </div>
            )}

            {/* JSON Viewer */}
            <div className="flex-1 overflow-auto bg-[#080b10] p-4">
              {specStatus === 'loading' && (
                <div className="py-12 text-center text-xs text-slate-400">
                  Fetching /.well-known/agent-network.json...
                </div>
              )}

              {specStatus === 'error' && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                  Failed to load manifest: {specError}
                </div>
              )}

              {spec && (
                <pre className="font-mono text-[11.5px] leading-relaxed">
                  {jsonLines.map((line, idx) => (
                    <div key={idx} className="flex hover:bg-slate-900/60">
                      <span className="mr-4 w-7 shrink-0 select-none text-right text-slate-600">
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre">
                        <JsonLine line={line} />
                      </span>
                    </div>
                  ))}
                </pre>
              )}
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#0a0d13] px-5 py-3">
              <button
                type="button"
                onClick={handleTestPostMessage}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <Send className="h-3.5 w-3.5 text-sky-400" />
                <span>Send Test postMessage A2A Call</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  disabled={!spec}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="cursor-pointer rounded-md bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700"
                >
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
