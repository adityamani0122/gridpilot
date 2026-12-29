import { z } from 'zod'
import { detectAnomalies, type AnomalySummary } from '../engine/auditor'
import { getSchemaSummary } from '../engine/duckdbClient'
import {
  buildDeduplicateSQL,
  buildPIIScrubSQL,
  profileTable,
  type TableProfile,
} from '../engine/profiler'
import {
  reconcileTables,
  type ReconcileStatus,
  type ReconciliationSummary,
} from '../engine/reconciler'
import {
  chatCompletion,
  isBYOKConfigured,
  type ChatMessage,
  type OpenAIToolDefinition,
} from './llmAdapter'
import {
  beginRecordedRun,
  dispatchOp,
  type AgentRole,
  type DiscrepancyCategory,
  type DiscrepancyItem,
} from './opBus'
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
      llm_boundary: z.string().optional(),
    })
    .optional(),
  capabilities: z
    .object({
      local_ingestion: z.array(z.string()),
      immutable_snapshots: z.boolean(),
      deterministic_replay: z.boolean(),
      self_healing_sql_retries: z.number(),
      export_formats: z.array(z.string()),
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

const SQLArchitectResponseSchema = z.object({
  explanation: z.string().min(1),
  sql: z.string().min(1),
  affectedDescription: z.string().optional(),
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

function resolvePhysicalNameForTable(baseTable: string): string {
  const state = useGridStore.getState()
  const track = state.snapshotsByTable[baseTable]
  const activeSnap =
    track && track.entries[track.index] ? track.entries[track.index] : null
  return activeSnap ? activeSnap.tableName : baseTable
}

function getActivePhysicalTable(): {
  baseTable: string
  physicalTable: string
} | null {
  const state = useGridStore.getState()
  if (state.activeSourceMode !== 'duckdb' || !state.activeTableName) {
    return null
  }
  return {
    baseTable: state.activeTableName,
    physicalTable: resolvePhysicalNameForTable(state.activeTableName),
  }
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

// ============================================================================
// PHASE 3: REAL LOCAL PROFILER, PII SCRUBBER, DEDUPLICATOR & SQL ARCHITECT
// ============================================================================

function formatProfileSummaryMessage(profile: TableProfile): string {
  const parts: string[] = [
    `Profiled ${profile.totalRows.toLocaleString()} rows × ${profile.columnCount} columns in "${profile.tableName}" (${profile.durationMs} ms, 0 API calls).`,
  ]

  if (profile.piiColumns.length > 0) {
    parts.push(
      `PII detected in ${profile.piiColumns.length} column${profile.piiColumns.length === 1 ? '' : 's'}: ${profile.piiColumns.map((p) => `${p.column} (${p.piiType})`).join(', ')}.`,
    )
  } else {
    parts.push('No unmasked PII columns detected.')
  }

  if (profile.duplicateIdColumns.length > 0) {
    parts.push(
      `Duplicate IDs: ${profile.duplicateIdColumns.map((d) => `${d.duplicateCount} in ${d.column}`).join(', ')}.`,
    )
  } else if (profile.exactDuplicateRows > 0) {
    parts.push(`Exact duplicate rows: ${profile.exactDuplicateRows}.`)
  }

  if (profile.mixedDateColumns.length > 0) {
    parts.push(
      `Mixed date formats: ${profile.mixedDateColumns.map((m) => `${m.column} (${m.formatsDetected.join(' / ')})`).join(', ')}.`,
    )
  }

  if (profile.whitespaceColumns.length > 0) {
    parts.push(
      `Whitespace issues in: ${profile.whitespaceColumns.map((w) => w.column).join(', ')}.`,
    )
  }

  const nullCols = profile.columns.filter((c) => c.nullCount > 0)
  if (nullCols.length > 0) {
    parts.push(
      `Nulls found in ${nullCols.map((c) => `${c.name} (${c.nullPct}%)`).join(', ')}.`,
    )
  }

  return parts.join(' ')
}

export async function runLocalProfile(): Promise<TableProfile | null> {
  const ctx = getActivePhysicalTable()
  if (!ctx) return null

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return null

  store.setIsRunning(true)
  try {
    const profile = await profileTable(ctx.physicalTable, ctx.baseTable)
    useGridStore.getState().setTableProfile(ctx.physicalTable, profile)

    dispatchOp({
      type: 'addAgentLog',
      agent: 'profiler',
      status: profile.piiColumns.length > 0 ? 'warning' : 'success',
      toolName: 'profile_data',
      message: formatProfileSummaryMessage(profile),
      timestamp: nowTime(),
    })

    return profile
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Local table profiling failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'profiler',
      status: 'error',
      toolName: 'profile_data',
      message: `Profiling error: ${msg}`,
      timestamp: nowTime(),
    })
    return null
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

export async function runLocalScrubPII(): Promise<boolean> {
  const ctx = getActivePhysicalTable()
  if (!ctx) return false

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return false

  store.setIsRunning(true)
  try {
    let profile = store.profilesByTable[ctx.physicalTable]
    if (!profile) {
      profile = await profileTable(ctx.physicalTable, ctx.baseTable)
      useGridStore.getState().setTableProfile(ctx.physicalTable, profile)
    }

    if (profile.piiColumns.length === 0) {
      dispatchOp({
        type: 'addAgentLog',
        agent: 'profiler',
        status: 'info',
        toolName: 'scrub_pii',
        message: `No unmasked PII columns detected in "${ctx.baseTable}". Your current snapshot is already clean.`,
        timestamp: nowTime(),
      })
      return false
    }

    const columns = useGridStore.getState().gridColumns
    const sql = buildPIIScrubSQL(ctx.physicalTable, columns, profile.piiColumns)
    const maskedColList = profile.piiColumns.map((c) => c.column).join(', ')

    const snapResult = await useGridStore
      .getState()
      .runTransformSnapshot(sql, `Masked PII (${maskedColList})`, {
        silentLog: true,
        rethrow: true,
      })

    if (!snapResult) return false

    const updatedProfile = await profileTable(
      snapResult.snapshot.tableName,
      ctx.baseTable,
    )
    useGridStore
      .getState()
      .setTableProfile(snapResult.snapshot.tableName, updatedProfile)

    dispatchOp({
      type: 'addAgentLog',
      agent: 'profiler',
      status: 'success',
      toolName: 'scrub_pii',
      sql,
      message: `Masked ${profile.piiColumns.length} PII column${profile.piiColumns.length === 1 ? '' : 's'} (${maskedColList}) across ${snapResult.result.totalRows.toLocaleString()} rows locally in ${snapResult.result.durationMs} ms (snapshot v${snapResult.snapshot.version}). Use Undo anytime.`,
      timestamp: nowTime(),
    })

    dispatchOp({
      type: 'addBannerAlert',
      level: 'success',
      text: `PII masked locally (${maskedColList}) — snapshot v${snapResult.snapshot.version} active. 0 rows left your browser.`,
    })

    return true
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PII masking failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'profiler',
      status: 'error',
      toolName: 'scrub_pii',
      message: `PII scrubbing failed: ${msg}`,
      timestamp: nowTime(),
    })
    return false
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

export async function runLocalDeduplicate(): Promise<boolean> {
  const ctx = getActivePhysicalTable()
  if (!ctx) return false

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return false

  store.setIsRunning(true)
  try {
    let profile = store.profilesByTable[ctx.physicalTable]
    if (!profile) {
      profile = await profileTable(ctx.physicalTable, ctx.baseTable)
      useGridStore.getState().setTableProfile(ctx.physicalTable, profile)
    }

    const beforeCount = profile.totalRows
    const primaryDupIdCol = profile.duplicateIdColumns[0]?.column
    const sql = buildDeduplicateSQL(ctx.physicalTable, primaryDupIdCol)
    const label = primaryDupIdCol
      ? `Deduplicated by ${primaryDupIdCol}`
      : 'Removed exact duplicates'

    const snapResult = await useGridStore
      .getState()
      .runTransformSnapshot(sql, label, {
        silentLog: true,
        rethrow: true,
      })

    if (!snapResult) return false

    const afterCount = snapResult.result.totalRows
    const removed = Math.max(0, beforeCount - afterCount)

    const updatedProfile = await profileTable(
      snapResult.snapshot.tableName,
      ctx.baseTable,
    )
    useGridStore
      .getState()
      .setTableProfile(snapResult.snapshot.tableName, updatedProfile)

    dispatchOp({
      type: 'addAgentLog',
      agent: 'sql_architect',
      status: 'success',
      toolName: 'clean_table',
      sql,
      message:
        removed > 0
          ? `Removed ${removed.toLocaleString()} duplicate row${removed === 1 ? '' : 's'} (${beforeCount.toLocaleString()} → ${afterCount.toLocaleString()} rows in ${snapResult.result.durationMs} ms, snapshot v${snapResult.snapshot.version}).`
          : `Checked "${ctx.baseTable}" — 0 duplicate rows found (${afterCount.toLocaleString()} unique rows).`,
      timestamp: nowTime(),
    })

    if (removed > 0) {
      dispatchOp({
        type: 'addBannerAlert',
        level: 'success',
        text: `Removed ${removed} duplicate rows (${beforeCount.toLocaleString()} → ${afterCount.toLocaleString()}) in snapshot v${snapResult.snapshot.version}.`,
      })
    }

    return true
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Deduplication failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'sql_architect',
      status: 'error',
      toolName: 'clean_table',
      message: `Deduplication failed: ${msg}`,
      timestamp: nowTime(),
    })
    return false
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

// ============================================================================
// PHASE 4: REAL MULTI-FILE RECONCILIATION & STATISTICAL ANOMALY AUDITOR
// ============================================================================

function mapReconcileStatus(status: ReconcileStatus): {
  category: DiscrepancyCategory
  label: string
} {
  switch (status) {
    case 'MISSING_IN_PAYOUTS':
      return { category: 'MISSING', label: 'Missing Payout' }
    case 'ORPHAN_IN_PAYOUTS':
      return { category: 'MISSING', label: 'Orphan Payout' }
    case 'AMOUNT_VARIANCE':
      return { category: 'VARIANCE', label: 'Amount Variance' }
    case 'DUPLICATE_PAYOUT':
      return { category: 'DUPLICATE', label: 'Duplicate Payout' }
    case 'MATCHED':
      return { category: 'VARIANCE', label: 'Matched' }
  }
}

async function appendOptionalBYOKExecutiveNote(
  kind: 'reconciliation' | 'anomaly',
  aggregateKpis: ReconciliationSummary | AnomalySummary,
): Promise<void> {
  const store = useGridStore.getState()
  if (!isBYOKConfigured(store.byokConfig)) return

  try {
    // STRICT ZERO-UPLOAD: Only aggregate KPI counts/totals are sent — never raw rows.
    const response = await chatCompletion(
      store.byokConfig,
      [
        {
          role: 'system',
          content:
            'You are a concise financial audit advisor. Write a crisp 2-sentence executive audit takeaway based strictly on the provided aggregate KPI metrics. Do not invent numbers.',
        },
        {
          role: 'user',
          content: `Audit type: ${kind}\nAggregate KPIs (0 raw rows included):\n${JSON.stringify(aggregateKpis)}`,
        },
      ],
      undefined,
      { maxTokens: 120, temperature: 0.2 },
    )

    const note = response.content.trim()
    if (note) {
      dispatchOp({
        type: 'addAgentLog',
        agent: 'auditor',
        status: 'info',
        toolName: 'executive_summary',
        message: note,
        timestamp: nowTime(),
      })
    }
  } catch {
    // Never fail local audit if optional BYOK commentary call fails
  }
}

export async function runLocalReconcile(): Promise<boolean> {
  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return false

  const sourceTables = store.loadedTables.filter(
    (t) => t.name !== 'reconciliation_audit',
  )
  if (sourceTables.length < 2) {
    dispatchOp(
      {
        type: 'addAgentLog',
        agent: 'sql_architect',
        status: 'warning',
        toolName: 'reconcile_files',
        message:
          'Load at least 2 local tables (e.g., store_orders + upi_payouts) before running multi-file reconciliation.',
        timestamp: nowTime(),
      },
      { record: false },
    )
    return false
  }

  const leftTable = sourceTables[0].name
  const rightTable = sourceTables[1].name
  const leftPhysical = resolvePhysicalNameForTable(leftTable)
  const rightPhysical = resolvePhysicalNameForTable(rightTable)

  beginRecordedRun()
  store.setIsRunning(true)

  try {
    dispatchOp({
      type: 'addAgentLog',
      agent: 'orchestrator',
      status: 'running',
      message: `Reconciling "${leftTable}" against "${rightTable}" locally inside DuckDB-WASM (0 raw rows uploaded).`,
      timestamp: nowTime(),
    })

    const result = await reconcileTables(leftTable, rightTable, {
      leftPhysicalTable: leftPhysical,
      rightPhysicalTable: rightPhysical,
    })

    await useGridStore
      .getState()
      .registerMaterializedAuditTable(result.resultTableName, result.rowHighlights)

    useGridStore
      .getState()
      .addRecipeSqlStep(
        `Reconcile ${leftTable} vs ${rightTable} on ${result.plan.joinKey}`,
        result.sql,
      )

    const discrepancyItems: DiscrepancyItem[] = result.discrepancies.map((d) => {
      const mapped = mapReconcileStatus(d.category)
      return {
        id: `rec_${result.resultTableName}_${d.rowIndex}_${d.category}`,
        tableName: result.resultTableName,
        rowIndex: d.rowIndex,
        keyLabel: d.key,
        category: mapped.category,
        statusLabel: mapped.label,
        severity: d.severity,
        leftAmount: d.leftAmount,
        rightAmount: d.rightAmount,
        variance: d.variance,
        currency: result.summary.currency,
        reason: d.reason,
      }
    })

    dispatchOp({
      type: 'setDiscrepancyReport',
      mode: 'replace',
      discrepancies: discrepancyItems,
      reconciliationSummary: result.summary,
    })

    const amberRowIds = result.discrepancies
      .filter((d) => d.category === 'AMOUNT_VARIANCE')
      .map((d) => d.rowIndex)
    const redRowIds = result.discrepancies
      .filter((d) => d.category !== 'AMOUNT_VARIANCE')
      .map((d) => d.rowIndex)

    if (amberRowIds.length > 0) {
      dispatchOp({
        type: 'highlightRows',
        tableName: result.resultTableName,
        rowIds: amberRowIds,
        color: 'amber',
        reason: 'Settlement amount variance',
      })
    }
    if (redRowIds.length > 0) {
      dispatchOp({
        type: 'highlightRows',
        tableName: result.resultTableName,
        rowIds: redRowIds,
        color: 'red',
        reason: 'Missing or duplicate payout',
      })
    }

    // Preserve exact per-row audit reasons on the grid highlights
    useGridStore
      .getState()
      .setTableHighlights(result.resultTableName, result.rowHighlights)

    const { summary } = result
    dispatchOp({
      type: 'addAgentLog',
      agent: 'sql_architect',
      status: discrepancyItems.length > 0 ? 'warning' : 'success',
      toolName: 'reconcile_files',
      sql: result.sql,
      message: `Joined "${leftTable}" × "${rightTable}" on "${result.plan.joinKey}" (${summary.durationMs} ms): ${summary.matchRatePct}% matched (${summary.matchedCount}/${summary.totalRows}), ${summary.missingCount} missing payout${summary.missingCount === 1 ? '' : 's'}, ${summary.varianceCount} amount variance${summary.varianceCount === 1 ? '' : 's'}, ${summary.duplicatePayoutCount} duplicate payout${summary.duplicatePayoutCount === 1 ? '' : 's'}. Materialized "${result.resultTableName}".`,
      timestamp: nowTime(),
    })

    dispatchOp({ type: 'setActiveTab', tab: 'discrepancies' })

    dispatchOp({
      type: 'addBannerAlert',
      level: discrepancyItems.length > 0 ? 'warning' : 'success',
      text: `Reconciliation complete (${summary.matchRatePct}% match): ${summary.missingCount} missing, ${summary.varianceCount} variances, ${summary.duplicatePayoutCount} duplicates flagged.`,
    })

    await appendOptionalBYOKExecutiveNote('reconciliation', summary)
    return true
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Multi-file reconciliation failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'sql_architect',
      status: 'error',
      toolName: 'reconcile_files',
      message: `Reconciliation failed: ${msg}`,
      timestamp: nowTime(),
    })
    return false
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

export async function runLocalAnomalyAudit(): Promise<boolean> {
  const ctx = getActivePhysicalTable()
  if (!ctx) return false

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return false

  beginRecordedRun()
  store.setIsRunning(true)

  try {
    dispatchOp({
      type: 'addAgentLog',
      agent: 'auditor',
      status: 'running',
      message: `Scanning "${ctx.baseTable}" locally for Z-score outliers (|z| ≥ 2.5) and duplicate IDs inside DuckDB-WASM…`,
      timestamp: nowTime(),
    })

    const audit = await detectAnomalies(ctx.physicalTable, ctx.baseTable)

    useGridStore
      .getState()
      .addRecipeSqlStep(`Anomaly & Duplicate ID Audit (${ctx.baseTable})`, audit.sql)

    const anomalyItems: DiscrepancyItem[] = audit.anomalies.map((a) => ({
      id: `anom_${ctx.baseTable}_${a.rowIndex}_${a.category}_${a.column}`,
      tableName: ctx.baseTable,
      rowIndex: a.rowIndex,
      keyLabel: a.keyLabel,
      category: a.category === 'OUTLIER' ? 'OUTLIER' : 'DUPLICATE',
      statusLabel:
        a.category === 'OUTLIER' ? 'Statistical Outlier' : 'Duplicate ID',
      severity: a.severity,
      leftAmount: typeof a.value === 'number' ? a.value : null,
      rightAmount: null,
      variance: null,
      currency: a.currency,
      metricLabel:
        a.zScore !== null
          ? `z = ${a.zScore >= 0 ? '+' : ''}${a.zScore.toFixed(1)}σ`
          : a.column,
      reason: a.reason,
    }))

    dispatchOp({
      type: 'setDiscrepancyReport',
      mode: 'merge',
      discrepancies: anomalyItems,
      anomalySummary: audit.summary,
    })

    const highIds = audit.anomalies
      .filter((a) => a.severity === 'high')
      .map((a) => a.rowIndex)
    const medIds = audit.anomalies
      .filter((a) => a.severity === 'medium')
      .map((a) => a.rowIndex)

    if (medIds.length > 0) {
      dispatchOp({
        type: 'highlightRows',
        tableName: ctx.baseTable,
        rowIds: medIds,
        color: 'amber',
        reason: 'Duplicate ID or moderate anomaly',
      })
    }
    if (highIds.length > 0) {
      dispatchOp({
        type: 'highlightRows',
        tableName: ctx.baseTable,
        rowIds: highIds,
        color: 'red',
        reason: 'High-severity statistical outlier',
      })
    }

    // Preserve exact per-row Z-score / duplicate explanations on grid highlights
    useGridStore
      .getState()
      .setTableHighlights(ctx.baseTable, audit.rowHighlights)

    const { summary } = audit
    dispatchOp({
      type: 'addAgentLog',
      agent: 'auditor',
      status: anomalyItems.length > 0 ? 'warning' : 'success',
      toolName: 'detect_anomalies',
      sql: audit.sql,
      message: `Scanned ${summary.scannedRows.toLocaleString()} rows across [${summary.columnsScanned.join(', ') || 'IDs'}] in ${summary.durationMs} ms (0 API calls): found ${summary.outlierCount} statistical outlier${summary.outlierCount === 1 ? '' : 's'} and ${summary.duplicateIdCount} duplicate ID${summary.duplicateIdCount === 1 ? '' : 's'}.`,
      timestamp: nowTime(),
    })

    dispatchOp({
      type: 'addBannerAlert',
      level: anomalyItems.length > 0 ? 'warning' : 'success',
      text:
        anomalyItems.length > 0
          ? `Anomaly Auditor flagged ${summary.outlierCount} outlier${summary.outlierCount === 1 ? '' : 's'} and ${summary.duplicateIdCount} duplicate ID${summary.duplicateIdCount === 1 ? '' : 's'} in "${ctx.baseTable}".`
          : `Anomaly Auditor scanned "${ctx.baseTable}" — no statistical outliers or duplicate IDs detected.`,
    })

    await appendOptionalBYOKExecutiveNote('anomaly', summary)
    return true
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Anomaly audit failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'auditor',
      status: 'error',
      toolName: 'detect_anomalies',
      message: `Anomaly scan failed: ${msg}`,
      timestamp: nowTime(),
    })
    return false
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

// ============================================================================
// SELF-HEALING BYOK SQL ARCHITECT (ZERO-UPLOAD SCHEMA-ONLY)
// ============================================================================

function parseSQLArchitectJson(rawContent: string): {
  explanation: string
  sql: string
  affectedDescription?: string
} {
  const cleaned = rawContent
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Model did not return a valid JSON object.')
  }

  const candidate = cleaned.slice(firstBrace, lastBrace + 1)
  const parsed: unknown = JSON.parse(candidate)
  return SQLArchitectResponseSchema.parse(parsed)
}

function validateSafeSelectSQL(rawSql: string): string {
  const normalized = rawSql.trim().replace(/;+\s*$/, '')
  if (!/^(SELECT|WITH)\b/i.test(normalized)) {
    throw new Error('Generated SQL must be a read-only SELECT or WITH query.')
  }
  if (normalized.includes(';')) {
    throw new Error('Multiple SQL statements are not allowed.')
  }
  const forbidden = /\b(DROP|DELETE|TRUNCATE|ALTER|INSERT|UPDATE|ATTACH|DETACH|COPY|PRAGMA|CREATE)\b/i
  if (forbidden.test(normalized)) {
    throw new Error('Generated SQL contains a disallowed DDL/DML keyword.')
  }
  return normalized
}

async function runSelfHealingSQLArchitect(instruction: string): Promise<void> {
  const ctx = getActivePhysicalTable()
  if (!ctx) return

  const store = useGridStore.getState()
  if (!isBYOKConfigured(store.byokConfig)) {
    dispatchOp(
      {
        type: 'addAgentLog',
        agent: 'system',
        status: 'info',
        message:
          'Connect a BYOK API key (top right "API Key") for freeform natural-language SQL, or use the zero-key local actions above (Profile Table, Mask PII, Deduplicate, Scan Anomalies, Reconcile Tables).',
        timestamp: nowTime(),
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
    message: `Routing "${instruction}" to SQL Architect (${store.byokConfig.provider} · ${store.byokConfig.model}; schema-only metadata, 0 raw rows uploaded).`,
    timestamp: nowTime(),
  })

  try {
    const [schemaSummary, profile] = await Promise.all([
      getSchemaSummary(ctx.physicalTable),
      profileTable(ctx.physicalTable, ctx.baseTable),
    ])
    useGridStore.getState().setTableProfile(ctx.physicalTable, profile)

    const schemaContext = {
      activeTableIdentifier: ctx.physicalTable,
      logicalName: ctx.baseTable,
      rowCount: schemaSummary.rowCount,
      columns: profile.columns.map((c) => ({
        name: c.name,
        type: c.type,
        nullPct: c.nullPct,
        distinctCount: c.distinctCount,
        ...(c.min !== undefined ? { min: c.min, max: c.max, avg: c.avg } : {}),
        ...(c.piiType ? { piiType: c.piiType } : {}),
      })),
      exactDuplicateRows: profile.exactDuplicateRows,
      duplicateIdColumns: profile.duplicateIdColumns,
      mixedDateColumns: profile.mixedDateColumns,
      whitespaceColumns: profile.whitespaceColumns,
      maskedSampleRows: schemaSummary.maskedSampleRows,
    }

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: [
          'You are the GridPilot Pro Self-Healing SQL Architect for DuckDB-WASM.',
          'You NEVER receive raw user data — only schema metadata and 5 locally masked samples.',
          'Generate ONE read-only DuckDB SELECT (or WITH ... SELECT) query that transforms the table into a clean result.',
          `CRITICAL: Always query from the exact quoted table identifier "${ctx.physicalTable}".`,
          'Return STRICT JSON ONLY (no markdown prose outside JSON) matching:',
          '{ "explanation": "Short summary of what the SQL does", "sql": "SELECT ... FROM \\"...\\"", "affectedDescription": "Optional short impact note" }',
          'DuckDB tips:',
          '- For mixed date formats (YYYY-MM-DD, DD/MM/YYYY, MM-DD-YYYY), use COALESCE(try_strptime(trim(col), \'%Y-%m-%d\'), try_strptime(trim(col), \'%d/%m/%Y\'), try_strptime(trim(col), \'%m-%d-%Y\')) and strftime(..., \'%Y-%m-%d\').',
          '- For deduplicating by ID, use QUALIFY row_number() OVER (PARTITION BY "id_col") = 1.',
          '- Use regexp_replace(trim(col), \'\\s+\', \' \', \'g\') to normalize messy internal spaces.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `User instruction: ${instruction}`,
          '',
          `Zero-upload schema metadata (JSON):`,
          JSON.stringify(schemaContext, null, 2),
        ].join('\n'),
      },
    ]

    const maxRetries = 2
    let lastError = ''

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const response = await chatCompletion(store.byokConfig, messages, undefined, {
        temperature: 0.1,
      })

      let parsed: { explanation: string; sql: string; affectedDescription?: string }
      let safeSql: string

      try {
        parsed = parseSQLArchitectJson(response.content)
        safeSql = validateSafeSelectSQL(parsed.sql)
      } catch (parseErr) {
        lastError =
          parseErr instanceof Error ? parseErr.message : 'Invalid JSON or SQL output'
        if (attempt < maxRetries) {
          dispatchOp({
            type: 'addAgentLog',
            agent: 'sql_architect',
            status: 'warning',
            toolName: 'clean_table',
            message: `SQL Architect retrying (${attempt + 1}/${maxRetries}): ${lastError}`,
            timestamp: nowTime(),
          })
          messages.push({ role: 'assistant', content: response.content })
          messages.push({
            role: 'user',
            content: `Your response failed validation: ${lastError}. Reply with STRICT valid JSON containing a single DuckDB SELECT query against "${ctx.physicalTable}".`,
          })
          continue
        }
        throw new Error(lastError)
      }

      try {
        const snapResult = await useGridStore
          .getState()
          .runTransformSnapshot(safeSql, parsed.explanation, {
            silentLog: true,
            rethrow: true,
          })

        if (!snapResult) {
          throw new Error('Snapshot execution returned empty result.')
        }

        const updatedProfile = await profileTable(
          snapResult.snapshot.tableName,
          ctx.baseTable,
        )
        useGridStore
          .getState()
          .setTableProfile(snapResult.snapshot.tableName, updatedProfile)

        const retryNote =
          attempt > 0 ? ` (self-healed after ${attempt} retry)` : ''
        dispatchOp({
          type: 'addAgentLog',
          agent: 'sql_architect',
          status: 'success',
          toolName: 'clean_table',
          sql: safeSql,
          message: `${parsed.explanation}${retryNote}. Snapshot v${snapResult.snapshot.version}: ${snapResult.result.totalRows.toLocaleString()} rows in ${snapResult.result.durationMs} ms.`,
          timestamp: nowTime(),
        })

        dispatchOp({
          type: 'addBannerAlert',
          level: 'success',
          text: `${parsed.explanation} — snapshot v${snapResult.snapshot.version} (${snapResult.result.totalRows.toLocaleString()} rows).`,
        })
        return
      } catch (duckErr) {
        lastError =
          duckErr instanceof Error ? duckErr.message : 'DuckDB-WASM SQL error'

        if (attempt < maxRetries) {
          dispatchOp({
            type: 'addAgentLog',
            agent: 'sql_architect',
            status: 'warning',
            toolName: 'clean_table',
            sql: safeSql,
            message: `SQL Architect retrying (${attempt + 1}/${maxRetries}) after DuckDB error: ${lastError}`,
            timestamp: nowTime(),
          })

          messages.push({ role: 'assistant', content: response.content })
          messages.push({
            role: 'user',
            content: [
              `DuckDB-WASM rejected that SQL with error:`,
              lastError,
              `Failed SQL: ${safeSql}`,
              `Fix the DuckDB SQL syntax/types and return ONLY the corrected strict JSON object.`,
            ].join('\n'),
          })
          continue
        }

        throw new Error(`DuckDB SQL failed after ${maxRetries} retries: ${lastError}`)
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'SQL Architect failed'
    dispatchOp({
      type: 'addAgentLog',
      agent: 'sql_architect',
      status: 'error',
      toolName: 'clean_table',
      message: `SQL Architect error: ${errMsg}`,
      timestamp: nowTime(),
    })
    dispatchOp({
      type: 'addBannerAlert',
      level: 'error',
      text: `SQL Architect: ${errMsg}`,
    })
  } finally {
    useGridStore.getState().setIsRunning(false)
  }
}

// ============================================================================
// PHASE 1 MOCK TOOL DISPATCHER & DEMO INSURANCE WORKFLOW (PRESERVED)
// ============================================================================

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
          message: `Normalized USD numeric precision and standardized settlement statuses in "${tableName}" (Demo SQL transform).`,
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
    executeMockTool('profile_data', { tableName: 'stripe_vs_ledger_q4', detectPii: true })

    await wait(550)
    executeMockTool('scrub_pii', {
      tableName: 'stripe_vs_ledger_q4',
      columns: ['customer_email'],
      strategy: 'mask',
    })

    await wait(550)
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
    executeMockTool('detect_anomalies', {
      tableName: 'stripe_vs_ledger_q4',
      amountColumn: 'variance_usd',
      zScoreThreshold: 3.0,
    })

    await wait(600)
    dispatchOp({ type: 'setActiveTab', tab: 'charts' })
    dispatchOp({
      type: 'addAgentLog',
      agent: 'visualizer',
      status: 'success',
      toolName: 'export_recipe',
      message:
        'Generated variance breakdown chart and compiled deterministic 5-step audit recipe. Click "Replay" anytime for zero-API playback.',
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

async function handleNaturalLanguageRollback(instruction: string): Promise<boolean> {
  const store = useGridStore.getState()
  if (store.activeSourceMode !== 'duckdb' || !store.activeTableName) return false

  const lower = instruction.toLowerCase()
  const isPiiRevert =
    /\b(revert|undo|remove|rollback|roll\s*back|unmask|restore)\b.*\b(pii|mask|masked|masking|redact|redaction|original)\b|\bunmask\b/i.test(
      lower,
    )
  const isRedo = /\b(redo|re-?apply|step\s*forward)\b/i.test(lower)
  const isGeneralUndo =
    !isPiiRevert &&
    !isRedo &&
    /\b(undo|revert|rollback|roll\s*back|restore\s*original|previous\s*version|go\s*back)\b/i.test(
      lower,
    )

  if (!isPiiRevert && !isRedo && !isGeneralUndo) return false

  const history = store.snapshotHistory
  const currentIdx = store.historyIndex

  if (isPiiRevert) {
    if (history.length <= 1 || currentIdx <= 0) {
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'orchestrator',
          status: 'info',
          toolName: 'snapshot_rollback',
          message: `"${store.activeTableName}" is already at snapshot v0 (unmasked original).`,
          timestamp: nowTime(),
        },
        { record: false },
      )
      return true
    }

    // Find the snapshot immediately before the masking step, or fall back to v0
    let targetIdx = 0
    for (let i = currentIdx; i >= 1; i -= 1) {
      if (/mask(ed)?\s*pii|scrub/i.test(history[i].label)) {
        targetIdx = i - 1
        break
      }
    }

    const restored = await store.rollbackToSnapshotIndex(targetIdx)
    if (restored) {
      const refreshedProfile = await profileTable(
        restored.tableName,
        store.activeTableName,
      )
      useGridStore.getState().setTableProfile(restored.tableName, refreshedProfile)

      dispatchOp({
        type: 'addAgentLog',
        agent: 'orchestrator',
        status: 'success',
        toolName: 'snapshot_rollback',
        message: `PII masking is one-way in SQL, so GridPilot rolled back cleanly to immutable snapshot v${restored.version} (${restored.version === 0 ? 'unmasked original' : restored.label}) with 0 LLM calls.`,
        timestamp: nowTime(),
      })
      dispatchOp({
        type: 'addBannerAlert',
        level: 'success',
        text: `Rolled back to immutable snapshot v${restored.version} (${restored.version === 0 ? 'unmasked original' : restored.label}).`,
      })
    }
    return true
  }

  if (isRedo) {
    const nextSnap = await store.redo()
    if (nextSnap) {
      dispatchOp({
        type: 'addAgentLog',
        agent: 'orchestrator',
        status: 'success',
        toolName: 'snapshot_redo',
        message: `Stepped forward to snapshot v${nextSnap.version} (${nextSnap.label}) with 0 LLM calls.`,
        timestamp: nowTime(),
      })
    } else {
      dispatchOp(
        {
          type: 'addAgentLog',
          agent: 'orchestrator',
          status: 'info',
          toolName: 'snapshot_redo',
          message: 'Already at the latest snapshot version — nothing to redo.',
          timestamp: nowTime(),
        },
        { record: false },
      )
    }
    return true
  }

  // General Undo / Revert / Restore Original
  const restoreOriginal = /\boriginal\b|\bv0\b/i.test(lower)
  const restored = restoreOriginal
    ? await store.rollbackToSnapshotIndex(0)
    : await store.undo()

  if (restored) {
    const refreshedProfile = await profileTable(
      restored.tableName,
      store.activeTableName,
    )
    useGridStore.getState().setTableProfile(restored.tableName, refreshedProfile)
    dispatchOp({
      type: 'addAgentLog',
      agent: 'orchestrator',
      status: 'success',
      toolName: 'snapshot_undo',
      message: `Rolled back cleanly to immutable snapshot v${restored.version} (${restored.label}) with 0 LLM calls.`,
      timestamp: nowTime(),
    })
  } else {
    dispatchOp(
      {
        type: 'addAgentLog',
        agent: 'orchestrator',
        status: 'info',
        toolName: 'snapshot_undo',
        message: 'Already at snapshot v0 (original import) — nothing further to undo.',
        timestamp: nowTime(),
      },
      { record: false },
    )
  }
  return true
}

export async function runUserInstruction(instruction: string): Promise<void> {
  const trimmed = instruction.trim()
  if (!trimmed) return

  const store = useGridStore.getState()
  if (store.isRunning || store.isReplaying) return

  // When a real local DuckDB-WASM table is active, check rollback & deterministic audit intents first, then SQL Architect
  if (store.activeSourceMode === 'duckdb' && store.activeTableName) {
    if (await handleNaturalLanguageRollback(trimmed)) {
      return
    }

    const sourceTableCount = store.loadedTables.filter(
      (t) => t.name !== 'reconciliation_audit',
    ).length

    if (
      /\breconcil|match.*payout|compare.*table|missing.*payout/i.test(trimmed) &&
      sourceTableCount >= 2
    ) {
      await runLocalReconcile()
      return
    }

    if (/\banomal|outlier|z-?score|suspicious|audit.*amount/i.test(trimmed)) {
      await runLocalAnomalyAudit()
      return
    }

    await runSelfHealingSQLArchitect(trimmed)
    return
  }

  // Otherwise preserve Phase 1 BYOK tool-calling workflow on demo schema
  if (!isBYOKConfigured(store.byokConfig)) {
    dispatchOp(
      {
        type: 'addAgentLog',
        agent: 'system',
        status: 'warning',
        message:
          'No BYOK API key configured. Open "API Key" to connect OpenAI / Gemini / Groq / OpenRouter / Otari, load local files for zero-key profiling & reconciliation, or click "Demo Run".',
        timestamp: nowTime(),
      },
      { record: false },
    )
    dispatchOp(
      {
        type: 'addBannerAlert',
        level: 'info',
        text: 'Configure an API key for live LLM SQL calls, or load Sample Files / Demo Run.',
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

  const ctx = getActivePhysicalTable()
  const store = useGridStore.getState()
  if (ctx && toolName === 'profile_data') {
    void runLocalProfile()
    return {
      ok: true,
      tool: toolName,
      summary: `Triggered live DuckDB local profile on "${ctx.baseTable}".`,
    }
  }
  if (ctx && toolName === 'scrub_pii') {
    void runLocalScrubPII()
    return {
      ok: true,
      tool: toolName,
      summary: `Triggered live DuckDB PII scrubber on "${ctx.baseTable}".`,
    }
  }
  if (
    toolName === 'reconcile_files' &&
    store.loadedTables.filter((t) => t.name !== 'reconciliation_audit').length >= 2
  ) {
    void runLocalReconcile()
    return {
      ok: true,
      tool: toolName,
      summary: 'Triggered live DuckDB multi-file reconciliation.',
    }
  }
  if (ctx && toolName === 'detect_anomalies') {
    void runLocalAnomalyAudit()
    return {
      ok: true,
      tool: toolName,
      summary: `Triggered live DuckDB anomaly scan on "${ctx.baseTable}".`,
    }
  }

  return executeMockTool(toolName, args)
}
