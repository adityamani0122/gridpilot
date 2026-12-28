import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import {
  PROVIDER_PRESETS,
  fetchAvailableModels,
  resolveChatEndpoint,
  testConnection,
  type BYOKConfig,
  type BYOKProviderId,
  type ConnectionTestResult,
} from '../runtime/llmAdapter'
import { useGridStore } from '../store/useGridStore'

const PROVIDER_ORDER: BYOKProviderId[] = [
  'openai',
  'gemini',
  'groq',
  'openrouter',
  'custom',
]

function BYOKDrawerPanel({
  initialConfig,
  onClose,
}: {
  initialConfig: BYOKConfig
  onClose: () => void
}) {
  const setBYOKConfig = useGridStore((s) => s.setBYOKConfig)
  const clearBYOK = useGridStore((s) => s.clearBYOK)

  const [draft, setDraft] = useState<BYOKConfig>(initialConfig)
  const [showKey, setShowKey] = useState(false)
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [isLoadingModels, setIsLoadingModels] = useState(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [isTesting, setIsTesting] = useState(false)
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  const preset = PROVIDER_PRESETS[draft.provider]

  const handleProviderChange = (provider: BYOKProviderId) => {
    const nextPreset = PROVIDER_PRESETS[provider]
    setDraft((prev) => ({
      ...prev,
      provider,
      baseUrl: nextPreset.chatCompletionsUrl,
      model: nextPreset.defaultModel,
    }))
    setAvailableModels([])
    setModelsError(null)
    setTestResult(null)
  }

  const handleLoadModels = async () => {
    if (preset.requiresApiKey && !draft.apiKey.trim()) {
      setModelsError(`Enter your ${preset.shortLabel} API key first to load models.`)
      return
    }
    setIsLoadingModels(true)
    setModelsError(null)
    try {
      const models = await fetchAvailableModels(draft)
      setAvailableModels(models)
      if (models.length === 0) {
        setModelsError('No models returned by endpoint. You can still type any model ID manually.')
      }
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Unable to load models.')
    } finally {
      setIsLoadingModels(false)
    }
  }

  const handleTestConnection = async () => {
    setIsTesting(true)
    setTestResult(null)
    const result = await testConnection(draft)
    setTestResult(result)
    setIsTesting(false)
    if (result.ok) {
      setBYOKConfig(draft)
    }
  }

  const handleSave = () => {
    setBYOKConfig(draft)
    setSavedNotice(true)
    window.setTimeout(() => setSavedNotice(false), 1800)
  }

  const handleClear = () => {
    clearBYOK()
    const fresh = useGridStore.getState().byokConfig
    setDraft(fresh)
    setAvailableModels([])
    setTestResult(null)
    setModelsError(null)
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
      />

      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 32, stiffness: 320 }}
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0d1118] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-emerald-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Bring Your Own Key (BYOK)
              </h2>
              <p className="text-xs text-slate-400">
                OpenAI-compatible client • sessionStorage only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close BYOK Drawer"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Privacy notice */}
          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/8 p-3 text-xs text-emerald-200">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <p className="leading-relaxed">
              API keys are stored exclusively in{' '}
              <code className="rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-[11px]">
                sessionStorage
              </code>{' '}
              and automatically cleared when this tab closes. Raw table rows are never sent to
              LLM providers.
            </p>
          </div>

          {/* Provider Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              LLM Provider
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PROVIDER_ORDER.map((id) => {
                const item = PROVIDER_PRESETS[id]
                const active = draft.provider === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleProviderChange(id)}
                    className={[
                      'cursor-pointer rounded-md border px-3 py-2 text-left text-xs font-medium transition',
                      id === 'custom' ? 'col-span-2' : '',
                      active
                        ? 'border-emerald-500/70 bg-emerald-500/12 text-emerald-200'
                        : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:bg-slate-900',
                    ].join(' ')}
                  >
                    {item.shortLabel}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-slate-500">{preset.hint}</p>
          </div>

          {/* Base URL */}
          <div className="space-y-1.5">
            <label
              htmlFor="byok-base-url"
              className="block text-xs font-medium text-slate-300"
            >
              {draft.provider === 'custom'
                ? 'Custom Base / Chat Completions URL'
                : 'Resolved Chat Completions Endpoint'}
            </label>
            {draft.provider === 'custom' ? (
              <input
                id="byok-base-url"
                type="url"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder="http://localhost:8080/v1/chat/completions"
                className="w-full rounded-md border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none"
              />
            ) : (
              <div className="truncate rounded-md border border-slate-800/80 bg-slate-950/70 px-3 py-2 font-mono text-[11px] text-slate-400">
                {resolveChatEndpoint(draft)}
              </div>
            )}
          </div>

          {/* API Key */}
          <div className="space-y-1.5">
            <label
              htmlFor="byok-api-key"
              className="block text-xs font-medium text-slate-300"
            >
              API Key {preset.requiresApiKey ? '' : '(Optional)'}
            </label>
            <div className="relative">
              <input
                id="byok-api-key"
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder={preset.keyPlaceholder}
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-slate-700/80 bg-slate-950 py-2 pr-9 pl-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-slate-500 hover:text-slate-300"
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Freely Editable Model ID + Load Available Models */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="byok-model-id"
                className="block text-xs font-medium text-slate-300"
              >
                Model ID (Editable)
              </label>
              <button
                type="button"
                onClick={() => void handleLoadModels()}
                disabled={isLoadingModels}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100 disabled:opacity-50"
              >
                {isLoadingModels ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>Load Available Models</span>
              </button>
            </div>

            <input
              id="byok-model-id"
              type="text"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              placeholder={preset.modelPlaceholder}
              spellCheck={false}
              className="w-full rounded-md border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none"
            />

            {availableModels.length > 0 && (
              <div className="space-y-1">
                <label
                  htmlFor="byok-model-select"
                  className="block text-[11px] text-emerald-400"
                >
                  {availableModels.length} live models loaded from /models:
                </label>
                <select
                  id="byok-model-select"
                  value={availableModels.includes(draft.model) ? draft.model : ''}
                  onChange={(e) => {
                    if (e.target.value) {
                      setDraft({ ...draft, model: e.target.value })
                    }
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-emerald-500/70 focus:outline-none"
                >
                  <option value="">-- Select a fetched model ID --</option>
                  {availableModels.map((modelId) => (
                    <option key={modelId} value={modelId}>
                      {modelId}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {modelsError && (
              <p className="text-[11px] text-amber-400">{modelsError}</p>
            )}
          </div>

          {/* Test Connection Feedback */}
          {testResult && (
            <div
              className={[
                'flex items-start gap-2 rounded-lg border p-3 text-xs',
                testResult.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200',
              ].join(' ')}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="font-medium">
                  {testResult.ok
                    ? `Connection verified • ${testResult.latencyMs} ms`
                    : `Connection failed (${testResult.latencyMs} ms)`}
                </div>
                {testResult.ok && testResult.model && (
                  <div className="font-mono text-[11px] text-emerald-300/80">
                    Model: {testResult.model}
                  </div>
                )}
                {!testResult.ok && testResult.error && (
                  <div className="break-words text-[11px] text-rose-300/90">
                    {testResult.error}
                  </div>
                )}
              </div>
            </div>
          )}

          {savedNotice && (
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              Saved to sessionStorage for this browser tab.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-800 bg-[#0a0d13] px-5 py-3.5">
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-800 px-3 py-1.5 text-xs font-medium text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Key</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={isTesting}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            >
              {isTesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Test Connection</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="cursor-pointer rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              Save to Session
            </button>
          </div>
        </div>
      </motion.aside>
    </div>
  )
}

export function BYOKDrawer() {
  const isOpen = useGridStore((s) => s.isBYOKOpen)
  const setIsOpen = useGridStore((s) => s.setIsBYOKOpen)
  const storedConfig = useGridStore((s) => s.byokConfig)

  return (
    <AnimatePresence>
      {isOpen && (
        <BYOKDrawerPanel
          key="byok-drawer-panel"
          initialConfig={storedConfig}
          onClose={() => setIsOpen(false)}
        />
      )}
    </AnimatePresence>
  )
}
