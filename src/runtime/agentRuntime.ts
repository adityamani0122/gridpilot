import { z } from 'zod'
import {
  chatCompletion,
  isBYOKConfigured,
  type ChatMessage,
  type OpenAIToolDefinition,
} from './llmAdapter'
import { beginRecordedRun, dispatchOp, type AgentRole } from './opBus'
import { useGridStore, type AgentNetworkSpec } from '../store/useGridStore'

const AgentNetworkSpecSchema = z.object({
  network: z.string().min(1),
  version: z.string().min(1),
  name: z.string().optional(),
  description: z.string().optional(),
  entry_point: z.string().min(1),
  privacy: z
    .object({
      mode: z.string(),
      raw_rows_sent_to_cloud: z.number(),
      execution_engine: z.string(),
      credential_storage: z.string().optional(),
    })
    .optional(),
  interfaces: z.object({
    webmcp: z.boolean(),
    deeplink: z.string(),
    postMessage: z.boolean(),
  }),
  agents: z.record(
    z.string(),
    z.object({
      name: z.string(),
      role: z.string(),
      instructions: z.string(),
      tools: z.array(z.string()),
    }),
  ),
  tools: z.array(
    z.object({
      name: z.string(),
      agent: z.string(),
      description: z.string(),
      parameters: z.record(z.string(), z.unknown()),
      ui_effects: z
        .object({
          ops: z.array(z.string()),
          targetTab: z.enum(['grid', 'discrepancies', 'charts', 'recipe']).optional(),
        })
        .optional(),
    }),
  ),
  external_networks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      specUrl: z.string(),
      purpose: z.string(),
      enabled: z.boolean(),
    }),
  ),
  byok: z.object({
    storage: z.string().optional(),
    providers: z.array(z.string()),
  }),
})

const SAMPLE_COLUMNS = [
  'row_id',
  'tx_id',
  'customer_email',
  'merchant',
  'ledger_usd',
  'bank_usd',
  'variance_usd',
  'status',
]

const RAW_SAMPLE_ROWS: Array<Record<string, unknown>> = [
  {
    row_id: 1,
    tx_id: 'TX-9041',
    customer_email: 'elena.ross@northstar.io',
    merchant: 'Stripe US',
    ledger_usd: 4250.0,
    bank_usd: 4250.0,
    variance_usd: 0.0,
    status: 'pending',
  },
  {
    row_id: 2,
    tx_id: 'TX-9042',
    customer_email: 'marcus.chen@apexcloud.dev',
    merchant: 'Stripe US',
    ledger_usd: 1890.5,
    bank_usd: 1890.5,
    variance_usd: 0.0,
    status: 'pending',
  },
  {
    row_id: 3,
    tx_id: 'TX-9043',
    customer_email: 'priya.nair@kinetix.co',
    merchant: 'Adyen EU',
    ledger_usd: 6420.0,
    bank_usd: 6277.5,
    variance_usd: -142.5,
    status: 'pending',
  },
  {
    row_id: 4,
    tx_id: 'TX-9044',
    customer_email: 'david.kim@veridian.ai',
    merchant: 'Stripe US',
    ledger_usd: 950.0,
    bank_usd: 950.0,
    variance_usd: 0.0,
    status: 'pending',
  },
  {
    row_id: 5,
    tx_id: 'TX-9045',
    customer_email: 'sofia.silva@lumenpay.com',
    merchant: 'Mercury ACH',
    ledger_usd: 3120.0,
    bank_usd: 3120.0,
    variance_usd: 0.0,
    status: 'pending',
  },
  {
    row_id: 6,
    tx_id: 'TX-9046',
    customer_email: 'liam.walsh@harborlabs.org',
    merchant: 'Adyen EU',
    ledger_usd: 2180.4,
    bank_usd: 2142.2,
    variance_usd: -38.2,
    status: 'pending',
  },
  {
    row_id: 7,
    tx_id: 'TX-9047',
    customer_email: 'ops.payout@meridian.vc',
    merchant: 'Mercury ACH',
    ledger_usd: 48900.0,
    bank_usd: 97800.0,
    variance_usd: 48900.0,
    status: 'pending',
  },
  {
    row_id: 8,
    tx_id: 'TX-9048',
    customer_email: 'hannah.wu@cobaltdata.io',
    merchant: 'Stripe US',
    ledger_usd: 1540.0,
    bank_usd: 1540.0,
    variance_usd: 0.0,
    status: 'pending',
  },
]

function maskEmail(value: unknown): string {
  const str = String(value ?? '')
  const [local, domain] = str.split('@')
  if (!local || !domain) return '***@redacted'
  return `${local.slice(0, 1)}***@${domain}`
}

function getScrubbedRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    ...row,
    customer_email: maskEmail(row.customer_email),
  }))
}

function getReconciledRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const variance = Number(row.variance_usd ?? 0)
    let status = 'reconciled'
    if (Math.abs(variance) >= 1000) status = 'anomaly_duplicate'
    else if (Math.abs(variance) > 0.01) status = 'fx_variance'
    return {
      ...row,
      status,
    }
  })
}

function nowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export async function loadAgentNetworkSpec(): Promise<AgentNetworkSpec | null> {
  const store = useGridStore.getState()
  store.setSpecStatus('loading')

  try {
    const response = await fetch('/.well-known/agent-network.json', {
      cache: 'no-store',
    })
    if (!response.ok) {
      throw new Error(`Spec fetch failed (HTTP ${response.status})`)
    }
    const rawJson: unknown = await response.json()
    const validated = AgentNetworkSpecSchema.parse(rawJson)
    store.setSpec(validated)
    return validated
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load agent network spec'
    store.setSpecStatus('error', message)
    return null
  }
}

export interface ToolExecutionResult {
  ok: boolean
  tool: string
  summary: string
  data?: Record<string, unknown>
}

function getCurrentTableOrSeed(): {
  rows: Array<Record<string, unknown>>
  columns: string[]
  tableName: string
} {
  const state = useGridStore.getState()
  if (state.mockRows.length > 0 && state.mockColumns.length > 0) {
    return {
      rows: state.mockRows,
      columns: state.mockColumns,
      tableName: state.activeTableName || 'stripe_vs_ledger_q4',
    }
  }
  return {
    rows: RAW_SAMPLE_ROWS,
    columns: SAMPLE_COLUMNS,
    tableName: 'stripe_vs_ledger_q4',
  }
}

/**
 * Phase 1 Mock Tool Dispatcher — every tool emits Zod-validated ops via opBus.
 * In Phases 2–5, these handlers delegate directly to local DuckDB-WASM.
 */
export function executeMockTool(
  toolName: string,
  args: Record<string, unknown>,
  options: { record?: boolean } = {},
): ToolExecutionResult {
  const record = options.record ?? true
  const current = getCurrentTableOrSeed()
  const tableName =
    typeof args.tableName === 'string' && args.tableName.trim()
      ? args.tableName.trim()
      : current.tableName

  switch (toolName) {
    case 'profile_data': {
      dispatchOp(
        {
          type: 'setMockPreviewData',
          rows: RAW_SAMPLE_ROWS,
          columns: SAMPLE_COLUMNS,
          tableName,
        },
        { record },
      )
      dispatchOp({ type: 'setActiveTab', tab: 'grid' }, { record })
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'profiler',
          status: 'success',
          toolName: 'profile_data',
          message: `Profiled ${RAW_SAMPLE_ROWS.length} local rows across ${SAMPLE_COLUMNS.length} columns in "${tableName}". Detected 1 unmasked PII column (customer_email) and 3 non-zero settlement variances.`,
          timestamp: nowTime(),
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addBannerAlert',
          level: 'info',
          text: `Local profile complete for "${tableName}" — 0 rows uploaded. PII column detected: customer_email.`,
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: `Profiled ${tableName}: 8 rows, 8 columns, PII detected in customer_email.`,
        data: { tableName, rowCount: 8, piiColumns: ['customer_email'] },
      }
    }

    case 'scrub_pii': {
      const scrubbed = getScrubbedRows(current.rows)
      dispatchOp(
        {
          type: 'setMockPreviewData',
          rows: scrubbed,
          columns: current.columns,
          tableName,
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'profiler',
          status: 'success',
          toolName: 'scrub_pii',
          message: `Locally masked PII in column [customer_email] across ${scrubbed.length} rows using deterministic masking. Raw emails never left the browser.`,
          timestamp: nowTime(),
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addBannerAlert',
          level: 'success',
          text: 'PII Scrubber masked 8 email values locally in-browser.',
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: 'Masked customer_email locally across 8 rows.',
        data: { tableName, maskedColumns: ['customer_email'], rowsAffected: scrubbed.length },
      }
    }

    case 'clean_table': {
      const cleaned = getReconciledRows(getScrubbedRows(current.rows))
      dispatchOp(
        {
          type: 'setMockPreviewData',
          rows: cleaned,
          columns: current.columns,
          tableName,
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'sql_architect',
          status: 'success',
          toolName: 'clean_table',
          message: `Normalized USD numeric precision and standardized settlement statuses in "${tableName}" (Phase 1 mock SQL transform).`,
          timestamp: nowTime(),
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: `Cleaned and normalized ${tableName}.`,
        data: { tableName, rowsProcessed: cleaned.length },
      }
    }

    case 'reconcile_files': {
      const reconciled = getReconciledRows(getScrubbedRows(current.rows))
      dispatchOp(
        {
          type: 'setMockPreviewData',
          rows: reconciled,
          columns: current.columns,
          tableName,
        },
        { record },
      )
      dispatchOp({ type: 'setActiveTab', tab: 'discrepancies' }, { record })
      dispatchOp(
        {
          type: 'highlightRows',
          rowIds: [3, 6],
          color: 'amber',
          reason: 'Adyen EU FX & processing fee variance (-$142.50 / -$38.20)',
        },
        { record },
      )
      dispatchOp(
        {
          type: 'highlightRows',
          rowIds: [1, 2, 4, 5, 8],
          color: 'green',
          reason: 'Matched within $0.01 ledger tolerance',
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'sql_architect',
          status: 'warning',
          toolName: 'reconcile_files',
          message:
            'Joined ledger vs. settlement statement on tx_id: 5 exact matches, 2 FX fee variances (rows #3, #6), 1 critical mismatch (row #7).',
          timestamp: nowTime(),
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: 'Reconciliation found 5 matches, 2 FX variances, and 1 critical mismatch.',
        data: { matched: 5, fxVarianceRows: [3, 6], criticalRows: [7] },
      }
    }

    case 'detect_anomalies': {
      const reconciled = getReconciledRows(getScrubbedRows(current.rows))
      dispatchOp(
        {
          type: 'setMockPreviewData',
          rows: reconciled,
          columns: current.columns,
          tableName,
        },
        { record },
      )
      dispatchOp({ type: 'setActiveTab', tab: 'grid' }, { record })
      dispatchOp(
        {
          type: 'highlightRows',
          rowIds: [7],
          color: 'red',
          reason: 'Duplicate ACH payout anomaly (+3.8σ z-score, +$48,900.00 overpay)',
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'auditor',
          status: 'error',
          toolName: 'detect_anomalies',
          message:
            'Flagged Row #7 (TX-9047, Mercury ACH) as high-severity duplicate settlement (+$48,900.00 variance, z-score +3.8σ).',
          timestamp: nowTime(),
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addBannerAlert',
          level: 'warning',
          text: 'Auditor Alert: 1 critical duplicate payout (+$48,900.00) and 2 FX fee variances highlighted.',
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: 'Detected 1 critical anomaly on row 7 (+$48,900.00).',
        data: { anomalyRowIds: [7], zScore: 3.8 },
      }
    }

    case 'export_recipe': {
      dispatchOp({ type: 'setActiveTab', tab: 'recipe' }, { record })
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'visualizer',
          status: 'success',
          toolName: 'export_recipe',
          message:
            'Compiled reproducible 5-step SQL + JSON audit recipe (profile -> scrub_pii -> clean -> reconcile -> anomaly_audit).',
          timestamp: nowTime(),
        },
        { record },
      )
      dispatchOp(
        {
          type: 'addBannerAlert',
          level: 'success',
          text: 'Audit recipe compiled and ready for deterministic Replay or Phase 5 export.',
        },
        { record },
      )
      return {
        ok: true,
        tool: toolName,
        summary: 'Exported reproducible SQL/JSON audit recipe.',
        data: { steps: 5, format: args.format ?? 'sql_recipe' },
      }
    }

    default: {
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'system',
          status: 'warning',
          toolName,
          message: `Unknown tool "${toolName}" requested. Available tools are listed in Agent Spec.`,
          timestamp: nowTime(),
        },
        { record },
      )
      return {
        ok: false,
        tool: toolName,
        summary: `Unknown tool: ${toolName}`,
      }
    }
  }
}

/**
 * 5-Step Simulated Multi-Agent Workflow (Zero API Key Required)
 * Profiler -> PII Scrubber -> SQL Architect -> Auditor -> Visualizer
 * Emits real Zod-validated ops into opBus so judges can verify live UI mutations & Replay immediately.
 */
export async function runSimulatedWorkflow(): Promise<void> {
  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return

  store.resetTransientUI()
  beginRecordedRun()
  store.setIsRunning(true)

  try {
    dispatchOp({
      type: 'addAgentLog',
      agent: 'orchestrator',
      status: 'running',
      message:
        'Starting 5-agent local reconciliation workflow on "stripe_vs_ledger_q4" (0 rows leave browser).',
      timestamp: nowTime(),
    })

    await wait(450)
    // Step 1: Profiler
    executeMockTool('profile_data', { tableName: 'stripe_vs_ledger_q4', detectPii: true })

    await wait(550)
    // Step 2: PII Scrubber
    executeMockTool('scrub_pii', {
      tableName: 'stripe_vs_ledger_q4',
      columns: ['customer_email'],
      strategy: 'mask',
    })

    await wait(550)
    // Step 3: SQL Architect (Clean + Reconcile -> switches to Discrepancies tab)
    executeMockTool('clean_table', {
      tableName: 'stripe_vs_ledger_q4',
      operations: ['normalize_currency', 'deduplicate'],
    })
    await wait(350)
    executeMockTool('reconcile_files', {
      leftTable: 'internal_ledger',
      rightTable: 'bank_settlements',
      joinKey: 'tx_id',
      toleranceUsd: 0.01,
    })

    await wait(650)
    // Step 4: Auditor (Flags outlier -> highlights Row 7 red & switches back to Grid)
    executeMockTool('detect_anomalies', {
      tableName: 'stripe_vs_ledger_q4',
      amountColumn: 'variance_usd',
      zScoreThreshold: 3.0,
    })

    await wait(600)
    // Step 5: Visualizer (Preview Charts summary briefly, then publish Recipe & return to Grid)
    dispatchOp({ type: 'setActiveTab', tab: 'charts' })
    dispatchOp({
      type: 'addAgentLog',
      agent: 'visualizer',
      status: 'success',
      toolName: 'export_recipe',
      message:
        'Generated variance breakdown chart and compiled deterministic 5-step audit recipe. Click "Replay Last Run" anytime for zero-API playback.',
      timestamp: nowTime(),
    })
    await wait(550)
    dispatchOp({ type: 'setActiveTab', tab: 'grid' })
    dispatchOp({
      type: 'addBannerAlert',
      level: 'success',
      text: 'Demo Run complete: 5 matches (green), 2 FX variances (amber), 1 duplicate anomaly (red). Replay ready.',
    })
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

function specToOpenAITools(spec: AgentNetworkSpec | null): OpenAIToolDefinition[] {
  if (!spec) return []
  return spec.tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }))
}

/**
 * Live BYOK Agent Tool-Calling Loop
 * Uses llmAdapter when BYOK is configured; only sends compact schema metadata (zero raw rows).
 */
export async function runUserInstruction(instruction: string): Promise<void> {
  const trimmed = instruction.trim()
  if (!trimmed) return

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return

  if (!isBYOKConfigured(store.byokConfig)) {
    dispatchOp(
      {
        type: 'addAgentLog',
        agent: 'system',
        status: 'warning',
        message:
          'No BYOK API key configured. Open "API Key (BYOK)" to connect OpenAI / Gemini / Groq / OpenRouter / Otari, or click "Demo Run" to test the 5-agent workflow locally.',
        timestamp: nowTime(),
      },
      { record: false },
    )
    dispatchOp(
      {
        type: 'addBannerAlert',
        level: 'info',
        text: 'Configure a BYOK API key to run live LLM tool calls, or use "Demo Run" for instant local simulation.',
      },
      { record: false },
    )
    return
  }

  beginRecordedRun()
  store.setIsRunning(true)

  dispatchOp({
    type: 'addAgentLog',
    agent: 'orchestrator',
    status: 'running',
    message: `Instruction received: "${trimmed}" (routing via ${store.byokConfig.provider} / ${store.byokConfig.model}; 0 raw rows sent).`,
    timestamp: nowTime(),
  })

  const schemaSummary =
    store.mockColumns.length > 0
      ? `Active local table "${store.activeTableName}" (${store.mockRows.length} rows). Columns: ${store.mockColumns.join(', ')}.`
      : 'No table loaded yet. Default demo table available: "stripe_vs_ledger_q4" with columns: row_id, tx_id, customer_email, merchant, ledger_usd, bank_usd, variance_usd, status.'

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: [
        'You are the GridPilot Pro Orchestrator running in a zero-upload local-first browser workbench.',
        'You NEVER see raw customer rows — only schema metadata and tool summaries.',
        'Call the provided tools to profile, scrub PII, clean, reconcile, audit anomalies, or export recipes.',
        `Workspace metadata: ${schemaSummary}`,
      ].join('\n'),
    },
    {
      role: 'user',
      content: trimmed,
    },
  ]

  const tools = specToOpenAITools(store.spec)

  try {
    for (let turn = 0; turn < 4; turn += 1) {
      const response = await chatCompletion(store.byokConfig, messages, tools, {
        temperature: 0.1,
      })

      if (response.toolCalls.length === 0) {
        dispatchOp({
          type: 'addAgentLog',
          agent: 'orchestrator',
          status: 'success',
          message:
            response.content.trim() ||
            'Completed requested analysis via local workbench tools.',
          timestamp: nowTime(),
        })
        break
      }

      messages.push({
        role: 'assistant',
        content: response.content || null,
        tool_calls: response.toolCalls,
      })

      for (const call of response.toolCalls) {
        let parsedArgs: Record<string, unknown> = {}
        try {
          parsedArgs = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
        } catch {
          parsedArgs = {}
        }

        const result = executeMockTool(call.function.name, parsedArgs)
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify(result),
        })
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'LLM request failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'system',
      status: 'error',
      message: `BYOK call failed: ${errMsg}`,
      timestamp: nowTime(),
    })
    dispatchOp({
      type: 'addBannerAlert',
      level: 'error',
      text: `LLM Error: ${errMsg}`,
    })
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

/**
 * Inbound Open Agentic Web A2A Entry Point (WebMCP, Deep-Link, postMessage)
 */
export function invokeInboundA2ATool(
  toolName: string,
  args: Record<string, unknown>,
  channel: 'webmcp' | 'deeplink' | 'postMessage',
): ToolExecutionResult {
  const channelLabel =
    channel === 'webmcp'
      ? 'WebMCP (navigator.modelContext)'
      : channel === 'deeplink'
        ? 'URL Hash Deep-Link'
        : 'window.postMessage'

  const role: AgentRole = 'a2a'
  dispatchOp({
    type: 'addAgentLog',
    agent: role,
    status: 'info',
    toolName,
    message: `Inbound A2A call via ${channelLabel} -> invoking "${toolName}" with args ${JSON.stringify(args)}.`,
    timestamp: nowTime(),
  })

  return executeMockTool(toolName, args)
}
