import { z } from 'zod'
import { useGridStore } from '../store/useGridStore'

/**
 * Typed UI Mutation Bus (opBus) + Deterministic Zero-API Replay Engine
 * Agents NEVER touch the DOM directly; every UI change flows through Zod-validated ops.
 */

export const WorkspaceTabSchema = z.enum(['grid', 'discrepancies', 'charts', 'recipe'])
export type WorkspaceTab = z.infer<typeof WorkspaceTabSchema>

export const AgentRoleSchema = z.enum([
  'orchestrator',
  'profiler',
  'sql_architect',
  'auditor',
  'visualizer',
  'a2a',
  'system',
])
export type AgentRole = z.infer<typeof AgentRoleSchema>

export const AgentLogStatusSchema = z.enum([
  'running',
  'success',
  'warning',
  'error',
  'info',
])
export type AgentLogStatus = z.infer<typeof AgentLogStatusSchema>

export const HighlightColorSchema = z.enum(['red', 'green', 'amber'])
export type HighlightColor = z.infer<typeof HighlightColorSchema>

export const BannerLevelSchema = z.enum(['info', 'success', 'warning', 'error'])
export type BannerLevel = z.infer<typeof BannerLevelSchema>

export const SetActiveTabOpSchema = z.object({
  type: z.literal('setActiveTab'),
  tab: WorkspaceTabSchema,
})

export const AddAgentLogOpSchema = z.object({
  type: z.literal('addAgentLog'),
  agent: AgentRoleSchema,
  status: AgentLogStatusSchema,
  message: z.string().min(1),
  toolName: z.string().optional(),
  sql: z.string().optional(),
  timestamp: z.string(),
})

export const HighlightRowsOpSchema = z.object({
  type: z.literal('highlightRows'),
  rowIds: z.array(z.number().int()),
  color: HighlightColorSchema,
  reason: z.string().min(1),
})

export const AddBannerAlertOpSchema = z.object({
  type: z.literal('addBannerAlert'),
  level: BannerLevelSchema,
  text: z.string().min(1),
})

export const SetMockPreviewDataOpSchema = z.object({
  type: z.literal('setMockPreviewData'),
  rows: z.array(z.record(z.string(), z.unknown())),
  columns: z.array(z.string()),
  tableName: z.string().min(1),
})

export const UIOpSchema = z.discriminatedUnion('type', [
  SetActiveTabOpSchema,
  AddAgentLogOpSchema,
  HighlightRowsOpSchema,
  AddBannerAlertOpSchema,
  SetMockPreviewDataOpSchema,
])

export type UIOp = z.infer<typeof UIOpSchema>

export interface AgentLogEntry {
  id: string
  agent: AgentRole
  status: AgentLogStatus
  message: string
  toolName?: string
  sql?: string
  timestamp: string
}

export interface BannerAlert {
  id: string
  level: BannerLevel
  text: string
  timestamp: string
}

export interface RowHighlight {
  rowId: number
  color: HighlightColor
  reason: string
}

export interface RecordedOp {
  seq: number
  relativeMs: number
  op: UIOp
}

let eventLog: RecordedOp[] = []
let runOriginMs = 0
let replayAbortToken = 0

export function beginRecordedRun(): void {
  replayAbortToken += 1
  eventLog = []
  runOriginMs = performance.now()
  useGridStore.getState().setHasReplayLog(false)
}

export function getRecordedEventLog(): readonly RecordedOp[] {
  return [...eventLog]
}

export function clearRecordedEventLog(): void {
  replayAbortToken += 1
  eventLog = []
  useGridStore.getState().setHasReplayLog(false)
}

export function dispatchOp(
  rawOp: unknown,
  options: { record?: boolean } = {},
): UIOp {
  const parsed = UIOpSchema.parse(rawOp)
  const store = useGridStore.getState()
  store.applyOp(parsed)

  if (options.record !== false) {
    if (runOriginMs === 0) {
      runOriginMs = performance.now()
    }
    const relativeMs = Math.max(0, Math.round(performance.now() - runOriginMs))
    eventLog.push({
      seq: eventLog.length + 1,
      relativeMs,
      op: parsed,
    })
    if (!store.hasReplayLog) {
      store.setHasReplayLog(true)
    }
  }

  return parsed
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/**
 * Deterministic Replay Engine (Demo Insurance)
 * Resets transient UI state and replays the saved eventLog sequentially with ~450ms pacing
 * and ZERO LLM API calls.
 */
export async function replayLastRun(stepDelayMs = 450): Promise<void> {
  const store = useGridStore.getState()
  if (eventLog.length === 0 || store.isRunning || store.isReplaying) {
    return
  }

  const snapshot = [...eventLog]
  const myToken = ++replayAbortToken

  store.resetTransientUI()
  store.setIsReplaying(true)

  try {
    for (let index = 0; index < snapshot.length; index += 1) {
      if (replayAbortToken !== myToken) {
        return
      }
      const item = snapshot[index]
      dispatchOp(item.op, { record: false })
      if (index < snapshot.length - 1) {
        await sleep(stepDelayMs)
      }
    }
  } finally {
    if (replayAbortToken === myToken) {
      useGridStore.getState().setIsReplaying(false)
    }
  }
}
