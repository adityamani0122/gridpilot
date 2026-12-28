import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Eye, EyeOff, Loader2, RefreshCw, X } from 'lucide-react'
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
        setModelsError('No models returned by endpoint. You can still type any model ID.')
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
    <div className="fixed inset-0 z-50 flex justify-end p-3 sm:p-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/20 backdrop-blur-sm"
      />

      <motion.aside
        initial={{ x: 32, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 32, opacity: 0 }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 flex h-full w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_24px_64px_rgba(0,0,0,0.14)]"
      >
        {/* Sheet Header */}
        <div className="flex items-start justify-between border-b border-black/[0.05] px-6 py-5">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              API Key Settings
            </h2>
            <p className="mt-0.5 text-[13px] text-[#6E6E73]">
              Stored in sessionStorage only — cleared when tab closes
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close API Key Settings"
            className="cursor-pointer rounded-full p-1.5 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Apple Settings-Style Grouped Form Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Provider Selection */}
          <div className="space-y-2.5">
            <span className="block text-[12px] font-medium text-[#6E6E73]">Provider</span>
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
                      'cursor-pointer rounded-xl px-3.5 py-2.5 text-left text-[13px] font-medium transition',
                      id === 'custom' ? 'col-span-2' : '',
                      active
                        ? 'bg-[#0071E3] text-white shadow-[0_1px_2px_rgba(0,113,227,0.25)]'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#EBEBF0]',
                    ].join(' ')}
                  >
                    {item.shortLabel}
                  </button>
                )
              })}
            </div>
            <p className="text-[12px] leading-relaxed text-[#86868B]">{preset.hint}</p>
          </div>

          {/* Grouped Connection Rows */}
          <div className="overflow-hidden rounded-xl border border-black/[0.06] bg-[#F5F5F7]/70 divide-y divide-black/[0.06]">
            {/* Endpoint */}
            <div className="px-4 py-3.5">
              <label
                htmlFor="byok-base-url"
                className="block text-[12px] font-medium text-[#6E6E73]"
              >
                {draft.provider === 'custom' ? 'Base / Chat Completions URL' : 'Endpoint'}
              </label>
              {draft.provider === 'custom' ? (
                <input
                  id="byok-base-url"
                  type="url"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="http://localhost:8080/v1/chat/completions"
                  className="mt-1.5 w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 font-mono text-[12.5px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                />
              ) : (
                <div className="mt-1 truncate font-mono text-[12px] text-[#6E6E73]">
                  {resolveChatEndpoint(draft)}
                </div>
              )}
            </div>

            {/* API Key */}
            <div className="px-4 py-3.5">
              <label
                htmlFor="byok-api-key"
                className="block text-[12px] font-medium text-[#6E6E73]"
              >
                API Key {preset.requiresApiKey ? '' : '(Optional)'}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="byok-api-key"
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder={preset.keyPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-black/[0.08] bg-white py-2 pr-9 pl-3 font-mono text-[12.5px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-[#86868B] hover:text-[#1D1D1F]"
                >
                  {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {/* Model ID */}
            <div className="space-y-2.5 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="byok-model-id"
                  className="block text-[12px] font-medium text-[#6E6E73]"
                >
                  Model ID
                </label>
                <button
                  type="button"
                  onClick={() => void handleLoadModels()}
                  disabled={isLoadingModels}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#0071E3] transition hover:underline disabled:opacity-50"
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
                className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 font-mono text-[12.5px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
              />

              {availableModels.length > 0 && (
                <div className="space-y-1">
                  <label
                    htmlFor="byok-model-select"
                    className="block text-[11.5px] text-[#027A48]"
                  >
                    {availableModels.length} models loaded from provider
                  </label>
                  <select
                    id="byok-model-select"
                    value={availableModels.includes(draft.model) ? draft.model : ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        setDraft({ ...draft, model: e.target.value })
                      }
                    }}
                    className="w-full rounded-lg border border-black/[0.08] bg-white px-2.5 py-2 font-mono text-[12px] text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                  >
                    <option value="">Select a fetched model…</option>
                    {availableModels.map((modelId) => (
                      <option key={modelId} value={modelId}>
                        {modelId}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {modelsError && (
                <p className="text-[12px] text-[#B54708]">{modelsError}</p>
              )}
            </div>
          </div>

          {/* Connection Test Result */}
          {testResult && (
            <div
              className={[
                'rounded-xl px-4 py-3 text-[13px]',
                testResult.ok
                  ? 'bg-[#ECFDF3] text-[#027A48]'
                  : 'bg-[#FEF3F2] text-[#B42318]',
              ].join(' ')}
            >
              <div className="font-medium">
                {testResult.ok
                  ? `Connected · ${testResult.latencyMs} ms`
                  : `Connection failed (${testResult.latencyMs} ms)`}
              </div>
              {testResult.ok && testResult.model && (
                <div className="mt-0.5 font-mono text-[12px] opacity-80">
                  {testResult.model}
                </div>
              )}
              {!testResult.ok && testResult.error && (
                <div className="mt-0.5 break-words text-[12px] opacity-90">
                  {testResult.error}
                </div>
              )}
            </div>
          )}

          {savedNotice && (
            <div className="rounded-xl bg-[#ECFDF3] px-4 py-2.5 text-[13px] font-medium text-[#027A48]">
              Saved to sessionStorage for this browser tab.
            </div>
          )}

          <p className="text-[12px] leading-relaxed text-[#86868B]">
            Zero-upload guarantee: only table column metadata and tool summaries are shared with
            your configured model. Raw data never leaves your browser.
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] bg-[#F9F9FB] px-6 py-4">
          <button
            type="button"
            onClick={handleClear}
            className="cursor-pointer rounded-full px-3 py-1.5 text-[13px] font-medium text-[#86868B] transition hover:bg-[#FEF3F2] hover:text-[#B42318]"
          >
            Clear Key
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={isTesting}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#E8E8ED] px-4 py-1.5 text-[13px] font-medium text-[#1D1D1F] transition hover:bg-[#DCDCE2] disabled:opacity-50"
            >
              {isTesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Test</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="cursor-pointer rounded-full bg-[#0071E3] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#0077ED]"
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
