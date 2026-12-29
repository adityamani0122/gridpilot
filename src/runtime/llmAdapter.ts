/**
 * Unified BYOK OpenAI-Compatible LLM Adapter
 * - Supports OpenAI, Gemini (OpenAI-compatible), Groq, OpenRouter, and Custom / Mozilla Otari
 * - Persists credentials strictly in sessionStorage (never localStorage)
 * - Supports dynamic /models discovery + lightweight connection testing
 */

export type BYOKProviderId = 'openai' | 'gemini' | 'groq' | 'openrouter' | 'custom'

export interface BYOKConfig {
  provider: BYOKProviderId
  apiKey: string
  model: string
  baseUrl: string
}

export interface ProviderPreset {
  id: BYOKProviderId
  label: string
  shortLabel: string
  chatCompletionsUrl: string
  modelsUrl: string
  defaultModel: string
  modelPlaceholder: string
  keyPlaceholder: string
  requiresApiKey: boolean
  hint: string
}

export const PROVIDER_PRESETS: Record<BYOKProviderId, ProviderPreset> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    chatCompletionsUrl: 'https://api.openai.com/v1/chat/completions',
    modelsUrl: 'https://api.openai.com/v1/models',
    defaultModel: 'gpt-4.1-mini',
    modelPlaceholder: 'e.g. gpt-4.1-mini, gpt-4.1, o4-mini',
    keyPlaceholder: 'sk-...',
    requiresApiKey: true,
    hint: 'Direct browser-to-OpenAI calls using your session key.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (OpenAI-Compatible)',
    shortLabel: 'Gemini',
    chatCompletionsUrl:
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    defaultModel: 'gemini-flash-latest',
    modelPlaceholder: 'Click "Load Models" or enter any Gemini model ID',
    keyPlaceholder: 'AIza...',
    requiresApiKey: true,
    hint: 'Uses Gemini OpenAI-compatibility endpoint. Click "Load Available Models" for live IDs.',
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    shortLabel: 'Groq',
    chatCompletionsUrl: 'https://api.groq.com/openai/v1/chat/completions',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    defaultModel: 'llama-3.3-70b-versatile',
    modelPlaceholder: 'e.g. llama-3.3-70b-versatile, qwen-qwq-32b',
    keyPlaceholder: 'gsk_...',
    requiresApiKey: true,
    hint: 'Ultra-low latency inference via Groq OpenAI-compatible API.',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    chatCompletionsUrl: 'https://openrouter.ai/api/v1/chat/completions',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    defaultModel: 'openai/gpt-4.1-mini',
    modelPlaceholder: 'e.g. openai/gpt-4.1-mini, google/gemini-...',
    keyPlaceholder: 'sk-or-v1-...',
    requiresApiKey: true,
    hint: 'Access 200+ models across providers with a single OpenRouter key.',
  },
  custom: {
    id: 'custom',
    label: 'Custom / Mozilla Otari',
    shortLabel: 'Custom / Otari',
    chatCompletionsUrl: 'http://localhost:8080/v1/chat/completions',
    modelsUrl: 'http://localhost:8080/v1/models',
    defaultModel: 'local-model',
    modelPlaceholder: 'Enter custom or local model ID',
    keyPlaceholder: 'Optional bearer token (if required)',
    requiresApiKey: false,
    hint: 'Point to Mozilla Otari, Ollama, LM Studio, or any OpenAI-compatible endpoint.',
  },
}

const SESSION_STORAGE_KEY = 'gridpilot.byok.config.v1'

export function getDefaultBYOKConfig(provider: BYOKProviderId = 'openai'): BYOKConfig {
  const preset = PROVIDER_PRESETS[provider]
  return {
    provider,
    apiKey: '',
    model: preset.defaultModel,
    baseUrl: preset.chatCompletionsUrl,
  }
}

export function loadBYOKConfig(): BYOKConfig {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return getDefaultBYOKConfig('openai')
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return getDefaultBYOKConfig('openai')
    const parsed = JSON.parse(raw) as Partial<BYOKConfig>
    const provider: BYOKProviderId =
      parsed.provider && parsed.provider in PROVIDER_PRESETS
        ? parsed.provider
        : 'openai'
    const preset = PROVIDER_PRESETS[provider]
    return {
      provider,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model:
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model
          : preset.defaultModel,
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim().length > 0
          ? parsed.baseUrl
          : preset.chatCompletionsUrl,
    }
  } catch {
    return getDefaultBYOKConfig('openai')
  }
}

export function saveBYOKConfig(config: BYOKConfig): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(config))
}

export function clearBYOKConfig(): BYOKConfig {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
  }
  return getDefaultBYOKConfig('openai')
}

export function isBYOKConfigured(config: BYOKConfig): boolean {
  const preset = PROVIDER_PRESETS[config.provider]
  if (!config.model.trim()) return false
  if (preset.requiresApiKey) {
    return config.apiKey.trim().length > 0
  }
  return config.baseUrl.trim().length > 0
}

export function resolveChatEndpoint(config: BYOKConfig): string {
  if (config.provider !== 'custom') {
    return PROVIDER_PRESETS[config.provider].chatCompletionsUrl
  }
  const trimmed = config.baseUrl.trim().replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) return trimmed
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

export function resolveModelsEndpoint(config: BYOKConfig): string {
  if (config.provider !== 'custom') {
    return PROVIDER_PRESETS[config.provider].modelsUrl
  }
  const trimmed = config.baseUrl.trim().replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed.replace(/\/chat\/completions$/, '/models')
  }
  if (trimmed.endsWith('/models')) return trimmed
  if (trimmed.endsWith('/v1')) return `${trimmed}/models`
  return `${trimmed}/v1/models`
}

function buildAuthHeaders(config: BYOKConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  const key = config.apiKey.trim()
  if (key) {
    headers.Authorization = `Bearer ${key}`
  }
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] =
      typeof window !== 'undefined' ? window.location.origin : 'https://gridpilot.local'
    headers['X-Title'] = 'GridPilot Pro'
  }
  return headers
}

export interface OpenAIToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

export interface ChatCompletionOptions {
  maxTokens?: number
  temperature?: number
  toolChoice?: 'auto' | 'none'
  signal?: AbortSignal
}

export interface ChatCompletionResult {
  content: string
  toolCalls: ToolCall[]
  finishReason: string | null
  model: string
}

export async function chatCompletion(
  config: BYOKConfig,
  messages: ChatMessage[],
  tools?: OpenAIToolDefinition[],
  options: ChatCompletionOptions = {},
): Promise<ChatCompletionResult> {
  const endpoint = resolveChatEndpoint(config)
  const payload: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    temperature: options.temperature ?? 0.2,
  }

  if (typeof options.maxTokens === 'number') {
    payload.max_tokens = options.maxTokens
  }

  if (tools && tools.length > 0) {
    payload.tools = tools
    payload.tool_choice = options.toolChoice ?? 'auto'
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: buildAuthHeaders(config),
    body: JSON.stringify(payload),
    signal: options.signal,
  })

  if (!response.ok) {
    let detail = `HTTP ${response.status} ${response.statusText}`
    try {
      const errBody = (await response.json()) as {
        error?: { message?: string } | string
        message?: string
      }
      if (typeof errBody.error === 'string') {
        detail = errBody.error
      } else if (errBody.error?.message) {
        detail = errBody.error.message
      } else if (errBody.message) {
        detail = errBody.message
      }
    } catch {
      // Keep HTTP status fallback
    }
    if (/model.*(not\s*found|does\s*not\s*exist|decommissioned|deprecated|invalid|unavailable)/i.test(detail)) {
      detail = `${detail} — Open "API Key" and click "Load Available Models" to select an active model.`
    }
    throw new Error(detail)
  }

  const data = (await response.json()) as {
    model?: string
    choices?: Array<{
      finish_reason?: string | null
      message?: {
        content?: string | null
        tool_calls?: ToolCall[]
      }
    }>
  }

  const choice = data.choices?.[0]
  return {
    content: choice?.message?.content ?? '',
    toolCalls: choice?.message?.tool_calls ?? [],
    finishReason: choice?.finish_reason ?? null,
    model: data.model ?? config.model,
  }
}

export async function fetchAvailableModels(config: BYOKConfig): Promise<string[]> {
  const endpoint = resolveModelsEndpoint(config)
  const headers: Record<string, string> = {}
  const key = config.apiKey.trim()
  if (key) {
    headers.Authorization = `Bearer ${key}`
  }

  const response = await fetch(endpoint, {
    method: 'GET',
    headers,
  })

  if (!response.ok) {
    let detail = `HTTP ${response.status} ${response.statusText}`
    try {
      const errBody = (await response.json()) as {
        error?: { message?: string } | string
        message?: string
      }
      if (typeof errBody.error === 'string') detail = errBody.error
      else if (errBody.error?.message) detail = errBody.error.message
      else if (errBody.message) detail = errBody.message
    } catch {
      // Ignore parse failure
    }
    throw new Error(`Failed to fetch models: ${detail}`)
  }

  const body = (await response.json()) as {
    data?: Array<{ id?: string }>
    models?: Array<{ id?: string; name?: string }>
  }

  const rawList: Array<{ id?: string; name?: string }> = body.data ?? body.models ?? []
  const ids = rawList
    .map((item) => {
      const id = item.id ?? item.name ?? ''
      return id.replace(/^models\//, '').trim()
    })
    .filter((id) => id.length > 0)

  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b))
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number
  error?: string
  model?: string
}

export async function testConnection(config: BYOKConfig): Promise<ConnectionTestResult> {
  const preset = PROVIDER_PRESETS[config.provider]
  if (preset.requiresApiKey && !config.apiKey.trim()) {
    return {
      ok: false,
      latencyMs: 0,
      error: `Please enter an API key for ${preset.shortLabel}.`,
    }
  }
  if (!config.model.trim()) {
    return {
      ok: false,
      latencyMs: 0,
      error: 'Please enter or load a model ID first.',
    }
  }

  const startedAt = performance.now()
  try {
    const result = await chatCompletion(
      config,
      [{ role: 'user', content: 'Reply with OK.' }],
      undefined,
      { maxTokens: 5, temperature: 0 },
    )
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))
    return {
      ok: true,
      latencyMs,
      model: result.model,
    }
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))
    return {
      ok: false,
      latencyMs,
      error: err instanceof Error ? err.message : 'Unknown connection error',
    }
  }
}
