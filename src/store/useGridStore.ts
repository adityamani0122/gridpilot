import { create } from 'zustand'
import {
  clearBYOKConfig,
  loadBYOKConfig,
  saveBYOKConfig,
  type BYOKConfig,
} from '../runtime/llmAdapter'
import type {
  AgentLogEntry,
  BannerAlert,
  RowHighlight,
  UIOp,
  WorkspaceTab,
} from '../runtime/opBus'

export type SpecStatus = 'idle' | 'loading' | 'loaded' | 'error'

export interface AgentSpecTool {
  name: string
  agent: string
  description: string
  parameters: Record<string, unknown>
  ui_effects?: {
    ops: string[]
    targetTab?: WorkspaceTab
  }
}

export interface AgentSpecAgent {
  name: string
  role: string
  instructions: string
  tools: string[]
}

export interface AgentNetworkSpec {
  network: string
  version: string
  name?: string
  description?: string
  entry_point: string
  privacy?: {
    mode: string
    raw_rows_sent_to_cloud: number
    execution_engine: string
    credential_storage?: string
  }
  interfaces: {
    webmcp: boolean
    deeplink: string
    postMessage: boolean
  }
  agents: Record<string, AgentSpecAgent>
  tools: AgentSpecTool[]
  external_networks: Array<{
    id: string
    name: string
    specUrl: string
    purpose: string
    enabled: boolean
  }>
  byok: {
    storage?: string
    providers: string[]
  }
}

export interface A2AListenerStatus {
  webmcp: 'active' | 'unsupported' | 'initializing'
  deeplink: 'active' | 'initializing'
  postMessage: 'active' | 'initializing'
  registeredTools: number
}

interface GridStoreState {
  activeTab: WorkspaceTab
  spec: AgentNetworkSpec | null
  specStatus: SpecStatus
  specError: string | null
  a2aStatus: A2AListenerStatus
  byokConfig: BYOKConfig
  isBYOKOpen: boolean
  isSpecOpen: boolean
  agentLogs: AgentLogEntry[]
  banners: BannerAlert[]
  highlightedRows: Record<number, RowHighlight>
  isRunning: boolean
  isReplaying: boolean
  hasReplayLog: boolean
  mockRows: Array<Record<string, unknown>>
  mockColumns: string[]
  activeTableName: string

  setActiveTab: (tab: WorkspaceTab) => void
  setSpec: (spec: AgentNetworkSpec) => void
  setSpecStatus: (status: SpecStatus, error?: string | null) => void
  setA2AStatus: (status: Partial<A2AListenerStatus>) => void
  setBYOKConfig: (config: BYOKConfig) => void
  clearBYOK: () => void
  setIsBYOKOpen: (open: boolean) => void
  setIsSpecOpen: (open: boolean) => void
  setIsRunning: (running: boolean) => void
  setIsReplaying: (replaying: boolean) => void
  setHasReplayLog: (hasLog: boolean) => void
  dismissBanner: (id: string) => void
  applyOp: (op: UIOp) => void
  clearLogs: () => void
  resetTransientUI: () => void
  resetWorkspace: () => void
}

let idCounter = 0
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now()}_${idCounter}`
}

export const useGridStore = create<GridStoreState>((set) => ({
  activeTab: 'grid',
  spec: null,
  specStatus: 'idle',
  specError: null,
  a2aStatus: {
    webmcp: 'initializing',
    deeplink: 'initializing',
    postMessage: 'initializing',
    registeredTools: 0,
  },
  byokConfig: loadBYOKConfig(),
  isBYOKOpen: false,
  isSpecOpen: false,
  agentLogs: [],
  banners: [],
  highlightedRows: {},
  isRunning: false,
  isReplaying: false,
  hasReplayLog: false,
  mockRows: [],
  mockColumns: [],
  activeTableName: '',

  setActiveTab: (tab) => set({ activeTab: tab }),

  setSpec: (spec) => set({ spec, specStatus: 'loaded', specError: null }),

  setSpecStatus: (specStatus, error = null) =>
    set({ specStatus, specError: error ?? null }),

  setA2AStatus: (partial) =>
    set((state) => ({
      a2aStatus: { ...state.a2aStatus, ...partial },
    })),

  setBYOKConfig: (config) => {
    saveBYOKConfig(config)
    set({ byokConfig: config })
  },

  clearBYOK: () => {
    const reset = clearBYOKConfig()
    set({ byokConfig: reset })
  },

  setIsBYOKOpen: (isBYOKOpen) => set({ isBYOKOpen }),

  setIsSpecOpen: (isSpecOpen) => set({ isSpecOpen }),

  setIsRunning: (isRunning) => set({ isRunning }),

  setIsReplaying: (isReplaying) => set({ isReplaying }),

  setHasReplayLog: (hasReplayLog) => set({ hasReplayLog }),

  dismissBanner: (id) =>
    set((state) => ({
      banners: state.banners.filter((b) => b.id !== id),
    })),

  applyOp: (op) =>
    set((state) => {
      switch (op.type) {
        case 'setActiveTab':
          return { activeTab: op.tab }

        case 'addAgentLog':
          return {
            agentLogs: [
              ...state.agentLogs,
              {
                id: nextId('log'),
                agent: op.agent,
                status: op.status,
                message: op.message,
                toolName: op.toolName,
                timestamp: op.timestamp,
              },
            ],
          }

        case 'highlightRows': {
          const nextHighlights: Record<number, RowHighlight> = {
            ...state.highlightedRows,
          }
          for (const rowId of op.rowIds) {
            nextHighlights[rowId] = {
              rowId,
              color: op.color,
              reason: op.reason,
            }
          }
          return { highlightedRows: nextHighlights }
        }

        case 'addBannerAlert':
          return {
            banners: [
              ...state.banners.slice(-2),
              {
                id: nextId('banner'),
                level: op.level,
                text: op.text,
                timestamp: new Date().toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }),
              },
            ],
          }

        case 'setMockPreviewData':
          return {
            mockRows: op.rows,
            mockColumns: op.columns,
            activeTableName: op.tableName,
          }
      }
    }),

  clearLogs: () => set({ agentLogs: [], banners: [] }),

  resetTransientUI: () =>
    set({
      activeTab: 'grid',
      agentLogs: [],
      banners: [],
      highlightedRows: {},
      mockRows: [],
      mockColumns: [],
      activeTableName: '',
    }),

  resetWorkspace: () =>
    set({
      activeTab: 'grid',
      agentLogs: [],
      banners: [],
      highlightedRows: {},
      isRunning: false,
      isReplaying: false,
      hasReplayLog: false,
      mockRows: [],
      mockColumns: [],
      activeTableName: '',
    }),
}))
