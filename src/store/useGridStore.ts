import { create } from 'zustand'
import {
  createSnapshot,
  initDuckDB,
  listTables,
  loadFileToTable,
  queryRows,
  type ColumnMeta,
  type DuckDBQueryResult,
  type DuckDBTableInfo,
  type EngineStatus,
  type SnapshotEntry,
} from '../engine/duckdbClient'
import type { TableProfile } from '../engine/profiler'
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

interface TableSnapshotTrack {
  entries: SnapshotEntry[]
  index: number
}

interface GridStoreState {
  // Phase 1 core state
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
  rowHighlights: Record<number, RowHighlight>
  isRunning: boolean
  isReplaying: boolean
  hasReplayLog: boolean
  mockRows: Array<Record<string, unknown>>
  mockColumns: string[]
  activeTableName: string

  // Phase 2 & 3 DuckDB-WASM, Virtualized Grid, Snapshots & Profiler state
  engineStatus: EngineStatus
  engineError: string | null
  activeSourceMode: 'empty' | 'duckdb' | 'mock'
  loadedTables: DuckDBTableInfo[]
  activeRowCountsByTable: Record<string, number>
  profilesByTable: Record<string, TableProfile>
  gridColumns: ColumnMeta[]
  gridRows: Array<Record<string, unknown>>
  totalRowCount: number
  lastQueryMs: number | null
  isLoadingFiles: boolean
  tableError: string | null
  snapshotsByTable: Record<string, TableSnapshotTrack>
  snapshotHistory: SnapshotEntry[]
  historyIndex: number

  // Phase 1 actions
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

  // Phase 2 & 3 DuckDB, Snapshot & Profiler actions
  ensureEngineReady: () => Promise<void>
  ingestFiles: (files: File[]) => Promise<void>
  loadBundledDemoFiles: () => Promise<void>
  selectTable: (baseTableName: string) => Promise<void>
  runTransformSnapshot: (
    sql: string,
    label?: string,
    options?: { silentLog?: boolean; rethrow?: boolean },
  ) => Promise<{ snapshot: SnapshotEntry; result: DuckDBQueryResult } | null>
  undo: () => Promise<void>
  redo: () => Promise<void>
  setTableProfile: (physicalTableName: string, profile: TableProfile) => void
  clearTableError: () => void
}

let idCounter = 0
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now()}_${idCounter}`
}

function nowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function inferMockColumnType(
  col: string,
  rows: Array<Record<string, unknown>>,
): string {
  const sample = rows.find((r) => r[col] !== null && r[col] !== undefined)?.[col]
  if (typeof sample === 'number') {
    return Number.isInteger(sample) && col === 'row_id' ? 'INTEGER' : 'DOUBLE'
  }
  if (typeof sample === 'boolean') return 'BOOLEAN'
  return 'VARCHAR'
}

export const useGridStore = create<GridStoreState>((set, get) => ({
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
  rowHighlights: {},
  isRunning: false,
  isReplaying: false,
  hasReplayLog: false,
  mockRows: [],
  mockColumns: [],
  activeTableName: '',

  engineStatus: 'idle',
  engineError: null,
  activeSourceMode: 'empty',
  loadedTables: [],
  activeRowCountsByTable: {},
  profilesByTable: {},
  gridColumns: [],
  gridRows: [],
  totalRowCount: 0,
  lastQueryMs: null,
  isLoadingFiles: false,
  tableError: null,
  snapshotsByTable: {},
  snapshotHistory: [],
  historyIndex: -1,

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
                sql: op.sql,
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
          return {
            highlightedRows: nextHighlights,
            rowHighlights: nextHighlights,
          }
        }

        case 'addBannerAlert':
          return {
            banners: [
              ...state.banners.slice(-2),
              {
                id: nextId('banner'),
                level: op.level,
                text: op.text,
                timestamp: nowTime(),
              },
            ],
          }

        case 'setMockPreviewData': {
          const cols: ColumnMeta[] = op.columns.map((name) => ({
            name,
            type: inferMockColumnType(name, op.rows),
          }))
          return {
            mockRows: op.rows,
            mockColumns: op.columns,
            activeTableName: op.tableName,
            activeSourceMode: 'mock',
            gridColumns: cols,
            gridRows: op.rows,
            totalRowCount: op.rows.length,
            lastQueryMs: null,
            snapshotHistory: [],
            historyIndex: -1,
            tableError: null,
          }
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
      rowHighlights: {},
      mockRows: [],
      mockColumns: [],
      activeTableName: '',
      activeSourceMode: 'empty',
      gridColumns: [],
      gridRows: [],
      totalRowCount: 0,
      lastQueryMs: null,
      snapshotHistory: [],
      historyIndex: -1,
      tableError: null,
    }),

  resetWorkspace: () =>
    set({
      activeTab: 'grid',
      agentLogs: [],
      banners: [],
      highlightedRows: {},
      rowHighlights: {},
      isRunning: false,
      isReplaying: false,
      hasReplayLog: false,
      mockRows: [],
      mockColumns: [],
      activeTableName: '',
      activeSourceMode: 'empty',
      gridColumns: [],
      gridRows: [],
      totalRowCount: 0,
      lastQueryMs: null,
      snapshotHistory: [],
      historyIndex: -1,
      tableError: null,
    }),

  clearTableError: () => set({ tableError: null }),

  setTableProfile: (physicalTableName, profile) =>
    set((state) => ({
      profilesByTable: {
        ...state.profilesByTable,
        [physicalTableName]: profile,
      },
    })),

  ensureEngineReady: async () => {
    if (get().engineStatus === 'ready') return
    set({ engineStatus: 'loading', engineError: null })
    try {
      await initDuckDB()
      set({ engineStatus: 'ready', engineError: null })
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to initialize DuckDB-WASM'
      set({ engineStatus: 'error', engineError: msg, tableError: msg })
      throw err
    }
  },

  ingestFiles: async (files: File[]) => {
    if (files.length === 0) return
    // Clear stale Phase 1 banners/mock data immediately when loading real files
    set({
      isLoadingFiles: true,
      tableError: null,
      banners: [],
      mockRows: [],
      mockColumns: [],
      highlightedRows: {},
      rowHighlights: {},
    })
    const startedAt = performance.now()

    try {
      await get().ensureEngineReady()

      const loadedInfos: DuckDBTableInfo[] = []
      for (const file of files) {
        const info = await loadFileToTable(file)
        loadedInfos.push(info)
      }

      const allTables = await listTables()
      const nextSnapshotsByTable: Record<string, TableSnapshotTrack> = {
        ...get().snapshotsByTable,
      }
      const nextRowCounts: Record<string, number> = {
        ...get().activeRowCountsByTable,
      }
      const nextProfiles: Record<string, TableProfile> = {
        ...get().profilesByTable,
      }

      for (const tbl of allTables) {
        if (!(tbl.name in nextRowCounts)) {
          nextRowCounts[tbl.name] = tbl.rowCount
        }
      }

      for (const info of loadedInfos) {
        const v0: SnapshotEntry = {
          version: 0,
          tableName: info.name,
          baseTable: info.name,
          label: `Original (${info.sourceFileName ?? info.name})`,
          timestamp: nowTime(),
        }
        nextSnapshotsByTable[info.name] = {
          entries: [v0],
          index: 0,
        }
        nextRowCounts[info.name] = info.rowCount
        delete nextProfiles[info.name]
      }

      const targetTable = loadedInfos[0].name
      const queryRes = await queryRows(targetTable)
      const totalMs = Math.max(
        queryRes.durationMs,
        Math.round(performance.now() - startedAt),
      )
      const activeTrack = nextSnapshotsByTable[targetTable]

      set((state) => ({
        loadedTables: allTables,
        activeRowCountsByTable: nextRowCounts,
        profilesByTable: nextProfiles,
        activeTableName: targetTable,
        activeSourceMode: 'duckdb',
        activeTab: 'grid',
        gridColumns: queryRes.columns,
        gridRows: queryRes.rows,
        totalRowCount: queryRes.totalRows,
        lastQueryMs: totalMs,
        snapshotsByTable: nextSnapshotsByTable,
        snapshotHistory: activeTrack.entries,
        historyIndex: activeTrack.index,
        banners: [],
        mockRows: [],
        mockColumns: [],
        highlightedRows: {},
        rowHighlights: {},
        isLoadingFiles: false,
        tableError: null,
        agentLogs: [
          ...state.agentLogs,
          {
            id: nextId('log'),
            agent: 'system',
            status: 'success',
            toolName: 'duckdb_ingest',
            message: `Loaded ${loadedInfos.map((t) => `${t.name} (${t.rowCount.toLocaleString()} rows)`).join(', ')} locally into DuckDB-WASM in ${totalMs} ms. 0 rows left the browser.`,
            timestamp: nowTime(),
          },
        ],
      }))
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load file into DuckDB-WASM'
      set({ isLoadingFiles: false, tableError: msg })
    }
  },

  loadBundledDemoFiles: async () => {
    set({
      isLoadingFiles: true,
      tableError: null,
      banners: [],
      mockRows: [],
      mockColumns: [],
      highlightedRows: {},
      rowHighlights: {},
    })
    try {
      const demoSources = [
        { url: '/demo-data/store_orders.csv', filename: 'store_orders.csv' },
        { url: '/demo-data/upi_payouts.csv', filename: 'upi_payouts.csv' },
      ]

      const files: File[] = []
      for (const src of demoSources) {
        const res = await fetch(src.url, { cache: 'no-store' })
        if (!res.ok) {
          throw new Error(`Could not fetch ${src.filename} (HTTP ${res.status})`)
        }
        const blob = await res.blob()
        files.push(new File([blob], src.filename, { type: 'text/csv' }))
      }

      await get().ingestFiles(files)
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load bundled sample files'
      set({ isLoadingFiles: false, tableError: msg })
    }
  },

  selectTable: async (baseTableName: string) => {
    set({ isLoadingFiles: true, tableError: null })
    try {
      const track = get().snapshotsByTable[baseTableName]
      const activePhysicalTable =
        track && track.entries[track.index]
          ? track.entries[track.index].tableName
          : baseTableName

      const queryRes = await queryRows(activePhysicalTable)
      const ensuredTrack: TableSnapshotTrack = track ?? {
        entries: [
          {
            version: 0,
            tableName: baseTableName,
            baseTable: baseTableName,
            label: 'Original import',
            timestamp: nowTime(),
          },
        ],
        index: 0,
      }

      set((state) => ({
        activeTableName: baseTableName,
        activeSourceMode: 'duckdb',
        activeRowCountsByTable: {
          ...state.activeRowCountsByTable,
          [baseTableName]: queryRes.totalRows,
        },
        gridColumns: queryRes.columns,
        gridRows: queryRes.rows,
        totalRowCount: queryRes.totalRows,
        lastQueryMs: queryRes.durationMs,
        snapshotsByTable: {
          ...state.snapshotsByTable,
          [baseTableName]: ensuredTrack,
        },
        snapshotHistory: ensuredTrack.entries,
        historyIndex: ensuredTrack.index,
        highlightedRows: {},
        rowHighlights: {},
        isLoadingFiles: false,
        tableError: null,
      }))
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : `Failed to query table "${baseTableName}"`
      set({ isLoadingFiles: false, tableError: msg })
    }
  },

  runTransformSnapshot: async (sql, label, options = {}) => {
    const state = get()
    if (state.activeSourceMode !== 'duckdb' || !state.activeTableName) {
      const msg = 'Load a local DuckDB table first before running SQL transforms.'
      set({ tableError: msg })
      if (options.rethrow) throw new Error(msg)
      return null
    }

    const baseTable = state.activeTableName
    set({ isLoadingFiles: true, tableError: null })

    try {
      const trimmedSql = sql.trim()
      const snapshotLabel =
        label?.trim() ||
        (trimmedSql.length > 48 ? `${trimmedSql.slice(0, 48)}…` : trimmedSql)

      const { snapshot, result } = await createSnapshot(
        baseTable,
        trimmedSql,
        snapshotLabel,
      )

      const existingTrack = state.snapshotsByTable[baseTable] ?? {
        entries: [
          {
            version: 0,
            tableName: baseTable,
            baseTable,
            label: 'Original import',
            timestamp: nowTime(),
          },
        ],
        index: 0,
      }

      const trimmedEntries = existingTrack.entries.slice(
        0,
        existingTrack.index + 1,
      )
      const nextEntries = [...trimmedEntries, snapshot]
      const nextIndex = nextEntries.length - 1

      set((prev) => ({
        activeRowCountsByTable: {
          ...prev.activeRowCountsByTable,
          [baseTable]: result.totalRows,
        },
        gridColumns: result.columns,
        gridRows: result.rows,
        totalRowCount: result.totalRows,
        lastQueryMs: result.durationMs,
        snapshotsByTable: {
          ...prev.snapshotsByTable,
          [baseTable]: {
            entries: nextEntries,
            index: nextIndex,
          },
        },
        snapshotHistory: nextEntries,
        historyIndex: nextIndex,
        highlightedRows: {},
        rowHighlights: {},
        isLoadingFiles: false,
        tableError: null,
        agentLogs: options.silentLog
          ? prev.agentLogs
          : [
              ...prev.agentLogs,
              {
                id: nextId('log'),
                agent: 'sql_architect',
                status: 'success',
                toolName: `snapshot_v${snapshot.version}`,
                sql: snapshot.sql,
                message: `Created immutable snapshot ${snapshot.tableName} (${result.totalRows.toLocaleString()} rows in ${result.durationMs} ms). Use Undo/Redo anytime.`,
                timestamp: nowTime(),
              },
            ],
      }))

      return { snapshot, result }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'DuckDB SQL execution failed'
      set({ isLoadingFiles: false, tableError: options.rethrow ? null : msg })
      if (options.rethrow) {
        throw err instanceof Error ? err : new Error(msg)
      }
      return null
    }
  },

  undo: async () => {
    const state = get()
    if (state.activeSourceMode !== 'duckdb' || !state.activeTableName) return
    const baseTable = state.activeTableName
    const track = state.snapshotsByTable[baseTable]
    if (!track || track.index <= 0) return

    const nextIndex = track.index - 1
    const targetSnap = track.entries[nextIndex]
    set({ isLoadingFiles: true, tableError: null })

    try {
      const result = await queryRows(targetSnap.tableName)
      set((prev) => ({
        activeRowCountsByTable: {
          ...prev.activeRowCountsByTable,
          [baseTable]: result.totalRows,
        },
        gridColumns: result.columns,
        gridRows: result.rows,
        totalRowCount: result.totalRows,
        lastQueryMs: result.durationMs,
        snapshotsByTable: {
          ...prev.snapshotsByTable,
          [baseTable]: { ...track, index: nextIndex },
        },
        snapshotHistory: track.entries,
        historyIndex: nextIndex,
        isLoadingFiles: false,
        tableError: null,
      }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Undo snapshot failed'
      set({ isLoadingFiles: false, tableError: msg })
    }
  },

  redo: async () => {
    const state = get()
    if (state.activeSourceMode !== 'duckdb' || !state.activeTableName) return
    const baseTable = state.activeTableName
    const track = state.snapshotsByTable[baseTable]
    if (!track || track.index >= track.entries.length - 1) return

    const nextIndex = track.index + 1
    const targetSnap = track.entries[nextIndex]
    set({ isLoadingFiles: true, tableError: null })

    try {
      const result = await queryRows(targetSnap.tableName)
      set((prev) => ({
        activeRowCountsByTable: {
          ...prev.activeRowCountsByTable,
          [baseTable]: result.totalRows,
        },
        gridColumns: result.columns,
        gridRows: result.rows,
        totalRowCount: result.totalRows,
        lastQueryMs: result.durationMs,
        snapshotsByTable: {
          ...prev.snapshotsByTable,
          [baseTable]: { ...track, index: nextIndex },
        },
        snapshotHistory: track.entries,
        historyIndex: nextIndex,
        isLoadingFiles: false,
        tableError: null,
      }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Redo snapshot failed'
      set({ isLoadingFiles: false, tableError: msg })
    }
  },
}))
