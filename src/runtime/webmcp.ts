import { invokeInboundA2ATool, type ToolExecutionResult } from './agentRuntime'
import { useGridStore, type AgentNetworkSpec } from '../store/useGridStore'

/**
 * Inbound Open Agentic Web Adapters:
 * 1. WebMCP (navigator.modelContext)
 * 2. URL Hash Deep-Link (/#task={tool}&payload={base64})
 * 3. window.postMessage ({ type: "GRIDPILOT_INVOKE", tool, args })
 */

interface ModelContextToolDescriptor {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute: (args: Record<string, unknown>) => Promise<ToolExecutionResult>
}

interface NavigatorModelContext {
  registerTool?: (tool: ModelContextToolDescriptor) => void | Promise<void>
  provideContext?: (context: { tools: ModelContextToolDescriptor[] }) => void | Promise<void>
}

declare global {
  interface Navigator {
    modelContext?: NavigatorModelContext
  }
}

function registerWebMCPTools(spec: AgentNetworkSpec | null): {
  supported: boolean
  registeredCount: number
} {
  if (typeof navigator === 'undefined' || !navigator.modelContext) {
    return { supported: false, registeredCount: 0 }
  }

  const tools = spec?.tools ?? []
  const descriptors: ModelContextToolDescriptor[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
    execute: async (args: Record<string, unknown>) =>
      invokeInboundA2ATool(tool.name, args ?? {}, 'webmcp'),
  }))

  try {
    if (typeof navigator.modelContext.provideContext === 'function') {
      void navigator.modelContext.provideContext({ tools: descriptors })
      return { supported: true, registeredCount: descriptors.length }
    }
    if (typeof navigator.modelContext.registerTool === 'function') {
      for (const descriptor of descriptors) {
        void navigator.modelContext.registerTool(descriptor)
      }
      return { supported: true, registeredCount: descriptors.length }
    }
  } catch {
    return { supported: false, registeredCount: 0 }
  }

  return { supported: false, registeredCount: 0 }
}

function decodeBase64Payload(encoded: string | null): Record<string, unknown> {
  if (!encoded) return {}
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(normalized)
    const parsed: unknown = JSON.parse(json)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

function handleHashDeepLink(): void {
  const hash = window.location.hash.replace(/^#/, '')
  if (!hash || !hash.includes('task=')) return

  const params = new URLSearchParams(hash)
  const tool = params.get('task')?.trim()
  if (!tool) return

  const payload = decodeBase64Payload(params.get('payload'))
  invokeInboundA2ATool(tool, payload, 'deeplink')
}

interface GridPilotInvokeMessage {
  type: 'GRIDPILOT_INVOKE'
  tool: string
  args?: Record<string, unknown>
  requestId?: string
}

function isGridPilotInvokeMessage(data: unknown): data is GridPilotInvokeMessage {
  if (!data || typeof data !== 'object') return false
  const candidate = data as Record<string, unknown>
  return (
    candidate.type === 'GRIDPILOT_INVOKE' &&
    typeof candidate.tool === 'string' &&
    candidate.tool.trim().length > 0
  )
}

export function initInboundA2A(spec: AgentNetworkSpec | null): () => void {
  const store = useGridStore.getState()

  const webmcpResult = registerWebMCPTools(spec)
  store.setA2AStatus({
    webmcp: webmcpResult.supported ? 'active' : 'unsupported',
    deeplink: 'active',
    postMessage: 'active',
    registeredTools: webmcpResult.registeredCount,
  })

  const onHashChange = () => {
    handleHashDeepLink()
  }

  const onMessage = (event: MessageEvent<unknown>) => {
    if (!isGridPilotInvokeMessage(event.data)) return
    const args =
      event.data.args && typeof event.data.args === 'object' ? event.data.args : {}
    const result = invokeInboundA2ATool(event.data.tool, args, 'postMessage')

    if (event.source && 'postMessage' in event.source) {
      try {
        ;(event.source as Window).postMessage(
          {
            type: 'GRIDPILOT_RESULT',
            requestId: event.data.requestId ?? null,
            result,
          },
          event.origin === 'null' ? '*' : event.origin,
        )
      } catch {
        // Ignore cross-origin reply errors in restricted sandboxes
      }
    }
  }

  window.addEventListener('hashchange', onHashChange)
  window.addEventListener('message', onMessage)

  // Process any deep-link hash already present on initial load
  handleHashDeepLink()

  return () => {
    window.removeEventListener('hashchange', onHashChange)
    window.removeEventListener('message', onMessage)
  }
}
