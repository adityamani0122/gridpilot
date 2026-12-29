import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Copy, X } from 'lucide-react'
import { useGridStore } from '../store/useGridStore'

function JsonLine({ line }: { line: string }) {
  const keyMatch = /^(\s*)"([^"]+)":(.*)$/.exec(line)
  if (!keyMatch) {
    return <span className="text-[#86868B]">{line}</span>
  }
  const [, indent, key, rest] = keyMatch
  const trimmed = rest.trim()

  let valueClass = 'text-[#424245]'
  if (trimmed.startsWith('"')) valueClass = 'text-[#0071E3]'
  else if (trimmed.startsWith('true') || trimmed.startsWith('false')) valueClass = 'text-[#B54708]'
  else if (/^-?\d/.test(trimmed)) valueClass = 'text-[#027A48]'

  return (
    <>
      <span>{indent}</span>
      <span className="font-medium text-[#1D1D1F]">&quot;{key}&quot;</span>
      <span className="text-[#86868B]">:</span>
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
  const activeSourceMode = useGridStore((s) => s.activeSourceMode)
  const activeTableName = useGridStore((s) => s.activeTableName)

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
      // Ignore clipboard restrictions
    }
  }

  const handleTestPostMessage = () => {
    const targetTable =
      activeSourceMode === 'duckdb' && activeTableName
        ? activeTableName
        : 'stripe_vs_ledger_q4'
    window.postMessage(
      {
        type: 'GRIDPILOT_INVOKE',
        tool: 'profile_data',
        args: { tableName: targetTable, detectPii: true },
        requestId: `self-test-${Date.now()}`,
      },
      window.location.origin,
    )
    setIsOpen(false)
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 bg-black/20 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_24px_64px_rgba(0,0,0,0.14)]"
          >
            {/* Header */}
            <div className="flex items-start justify-between border-b border-black/[0.05] px-6 py-5">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Agent Network Specification
                </h2>
                <p className="mt-0.5 font-mono text-[12px] text-[#6E6E73]">
                  /.well-known/agent-network.json
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close Agent Spec Inspector"
                className="cursor-pointer rounded-full p-1.5 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Quiet Inbound A2A Status Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.05] bg-[#F9F9FB] px-6 py-3 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-5">
                <span className="flex items-center gap-2 text-[#424245]">
                  <span
                    className={[
                      'h-1.5 w-1.5 rounded-full',
                      a2aStatus.webmcp === 'active' ? 'bg-[#10B981]' : 'bg-[#86868B]',
                    ].join(' ')}
                  />
                  <span>
                    WebMCP:{' '}
                    <span className="text-[#6E6E73]">
                      {a2aStatus.webmcp === 'active'
                        ? `Active (${a2aStatus.registeredTools})`
                        : 'Not in browser'}
                    </span>
                  </span>
                </span>

                <span className="flex items-center gap-2 text-[#424245]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                  <span>
                    Deep-Link: <span className="text-[#6E6E73]">Listening (#task=)</span>
                  </span>
                </span>

                <span className="flex items-center gap-2 text-[#424245]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                  <span>
                    PostMessage: <span className="text-[#6E6E73]">Listening</span>
                  </span>
                </span>
              </div>

              {spec && (
                <span className="tabular-nums text-[12px] text-[#86868B]">
                  {Object.keys(spec.agents).length} agents · {spec.tools.length} tools
                </span>
              )}
            </div>

            {/* Light Neutral JSON Surface */}
            <div className="flex-1 overflow-auto p-6">
              {specStatus === 'loading' && (
                <div className="py-12 text-center text-[13px] text-[#6E6E73]">
                  Loading /.well-known/agent-network.json…
                </div>
              )}

              {specStatus === 'error' && (
                <div className="rounded-xl bg-[#FEF3F2] p-4 text-[13px] text-[#B42318]">
                  Failed to load manifest: {specError}
                </div>
              )}

              {spec && (
                <pre className="overflow-x-auto rounded-xl bg-[#F5F5F7] p-5 font-mono text-[12px] leading-[1.65]">
                  {jsonLines.map((line, idx) => (
                    <div key={idx} className="flex rounded px-1 hover:bg-black/[0.03]">
                      <span className="mr-4 w-7 shrink-0 select-none text-right tabular-nums text-[#86868B]/70">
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] bg-[#F9F9FB] px-6 py-4">
              <button
                type="button"
                onClick={handleTestPostMessage}
                className="cursor-pointer rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[#0071E3] transition hover:bg-[#0071E3]/8"
              >
                Send Test postMessage A2A Call
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  disabled={!spec}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#E8E8ED] px-4 py-1.5 text-[13px] font-medium text-[#1D1D1F] transition hover:bg-[#DCDCE2] disabled:opacity-50"
                >
                  {copied ? (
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
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="cursor-pointer rounded-full bg-[#1D1D1F] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#3A3A3C]"
                >
                  Done
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
