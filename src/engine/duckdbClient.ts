import * as duckdb from '@duckdb/duckdb-wasm'
import duckdbEhWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import duckdbMvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import duckdbEhWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'
import duckdbMvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import * as XLSX from 'xlsx'

/**
 * Local-First In-Browser DuckDB-WASM Engine Client (Phase 2)
 * - Zero rows leave the browser
 * - Supports CSV, JSON, XLSX/XLS, and Parquet ingestion
 * - Immutable snapshot versioning for instant Undo / Redo
 * - Safe BigInt / Arrow Decimal / Date serialization for React & JSON
 */

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ColumnMeta {
  name: string
  type: string
}

export interface DuckDBTableInfo {
  name: string
  rowCount: number
  columnCount: number
  columns: ColumnMeta[]
  sourceFileName?: string
}

export interface DuckDBQueryResult {
  columns: ColumnMeta[]
  rows: Array<Record<string, unknown>>
  totalRows: number
  durationMs: number
}

export interface ExecuteSQLResult {
  columns: ColumnMeta[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  durationMs: number
}

export interface SnapshotEntry {
  version: number
  tableName: string
  baseTable: string
  label: string
  sql?: string
  timestamp: string
}

export interface SchemaSummary {
  tableName: string
  rowCount: number
  columnCount: number
  columns: ColumnMeta[]
  maskedSampleRows: Array<Record<string, unknown>>
}

let dbInstance: duckdb.AsyncDuckDB | null = null
let connInstance: duckdb.AsyncDuckDBConnection | null = null
let initPromise: Promise<void> | null = null
let engineStatus: EngineStatus = 'idle'
let engineError: string | null = null

const sourceFileMap = new Map<string, string>()
const snapshotCounterMap = new Map<string, number>()

export function getEngineStatus(): { status: EngineStatus; error: string | null } {
  return { status: engineStatus, error: engineError }
}

export function sanitizeTableName(rawName: string): string {
  const withoutExt = rawName.replace(/\.[^.]+$/, '')
  const cleaned = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!cleaned) return 'imported_table'
  return /^[0-9]/.test(cleaned) ? `t_${cleaned}` : cleaned
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`
}

function createBlobWorker(workerUrl: string): { worker: Worker; blobUrl: string } {
  const absoluteUrl = new URL(workerUrl, window.location.href).href
  const blob = new Blob([`importScripts(${JSON.stringify(absoluteUrl)});`], {
    type: 'text/javascript',
  })
  const blobUrl = URL.createObjectURL(blob)
  const worker = new Worker(blobUrl)
  return { worker, blobUrl }
}

async function bootWithBundle(bundle: duckdb.DuckDBBundle): Promise<{
  db: duckdb.AsyncDuckDB
  conn: duckdb.AsyncDuckDBConnection
}> {
  if (!bundle.mainWorker || !bundle.mainModule) {
    throw new Error('Incomplete DuckDB-WASM bundle configuration')
  }

  const { worker, blobUrl } = createBlobWorker(bundle.mainWorker)
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING)
  const db = new duckdb.AsyncDuckDB(logger, worker)

  try {
    const absoluteModule = new URL(bundle.mainModule, window.location.href).href
    const absolutePthread = bundle.pthreadWorker
      ? new URL(bundle.pthreadWorker, window.location.href).href
      : undefined
    await db.instantiate(absoluteModule, absolutePthread)
    const conn = await db.connect()
    return { db, conn }
  } catch (err) {
    worker.terminate()
    throw err
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

async function bootDuckDB(): Promise<void> {
  const localBundles: duckdb.DuckDBBundles = {
    mvp: {
      mainModule: duckdbMvpWasm,
      mainWorker: duckdbMvpWorker,
    },
    eh: {
      mainModule: duckdbEhWasm,
      mainWorker: duckdbEhWorker,
    },
  }

  // Try jsDelivr CDN bundle via Blob Worker first, with seamless local Vite asset fallback
  try {
    const cdnBundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles())
    const booted = await bootWithBundle(cdnBundle)
    dbInstance = booted.db
    connInstance = booted.conn
    return
  } catch {
    // Fallback cleanly to local Vite-served DuckDB-WASM assets (offline / restricted networks)
    const localBundle = await duckdb.selectBundle(localBundles)
    const booted = await bootWithBundle(localBundle)
    dbInstance = booted.db
    connInstance = booted.conn
  }
}

export async function initDuckDB(): Promise<void> {
  if (dbInstance && connInstance) {
    engineStatus = 'ready'
    return
  }
  if (initPromise) return initPromise

  engineStatus = 'loading'
  engineError = null

  initPromise = bootDuckDB()
    .then(() => {
      engineStatus = 'ready'
      engineError = null
    })
    .catch((err: unknown) => {
      engineStatus = 'error'
      engineError =
        err instanceof Error ? err.message : 'Failed to initialize DuckDB-WASM'
      initPromise = null
      throw err
    })

  return initPromise
}

async function getConnection(): Promise<{
  db: duckdb.AsyncDuckDB
  conn: duckdb.AsyncDuckDBConnection
}> {
  await initDuckDB()
  if (!dbInstance || !connInstance) {
    throw new Error('DuckDB-WASM connection is not available')
  }
  return { db: dbInstance, conn: connInstance }
}

function decodeDecimalUint32Array(words: Uint32Array, scale: number): number {
  let value = 0n
  for (let i = words.length - 1; i >= 0; i -= 1) {
    value = (value << 32n) | BigInt(words[i] >>> 0)
  }
  const bitLength = BigInt(words.length * 32)
  const signBit = 1n << (bitLength - 1n)
  if ((value & signBit) !== 0n) {
    value -= 1n << bitLength
  }
  const factor = Math.pow(10, scale)
  return Number(value) / factor
}

function serializeArrowValue(
  value: unknown,
  fieldType?: { scale?: number; typeId?: number; toString?: () => string },
): unknown {
  if (value === null || value === undefined) return null

  if (typeof value === 'bigint') {
    if (
      value >= BigInt(Number.MIN_SAFE_INTEGER) &&
      value <= BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      return Number(value)
    }
    return value.toString()
  }

  if (value instanceof Date) {
    const iso = value.toISOString()
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso
  }

  const typeStr = fieldType?.toString ? fieldType.toString() : ''

  if (value instanceof Uint32Array || value instanceof Int32Array) {
    if (typeof fieldType?.scale === 'number') {
      const unsigned = new Uint32Array(
        value.buffer,
        value.byteOffset,
        value.length,
      )
      return decodeDecimalUint32Array(unsigned, fieldType.scale)
    }
    return Array.from(value).join(',')
  }

  if (typeof value === 'number' && /Date|Timestamp/i.test(typeStr)) {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString()
      return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ')
    }
  }

  if (Array.isArray(value)) {
    return value.map((item) => serializeArrowValue(item))
  }

  if (typeof value === 'object') {
    const record: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      record[k] = serializeArrowValue(v)
    }
    return record
  }

  return value
}

function arrowTableToRows(arrowTable: {
  numRows: number
  schema: {
    fields: Array<{
      name: string
      type: { scale?: number; typeId?: number; toString: () => string }
    }>
  }
  getChildAt: (index: number) => { get: (rowIdx: number) => unknown } | null
}): {
  columns: ColumnMeta[]
  rows: Array<Record<string, unknown>>
} {
  const fields = arrowTable.schema.fields
  const columns: ColumnMeta[] = fields.map((f) => ({
    name: f.name,
    type: f.type.toString(),
  }))

  const vectors = fields.map((_, colIdx) => arrowTable.getChildAt(colIdx))
  const rows: Array<Record<string, unknown>> = new Array(arrowTable.numRows)

  for (let r = 0; r < arrowTable.numRows; r += 1) {
    const rowObj: Record<string, unknown> = {}
    for (let c = 0; c < fields.length; c += 1) {
      const field = fields[c]
      const rawVal = vectors[c]?.get(r)
      rowObj[field.name] = serializeArrowValue(rawVal, field.type)
    }
    rows[r] = rowObj
  }

  return { columns, rows }
}

async function describeTableColumns(
  conn: duckdb.AsyncDuckDBConnection,
  tableName: string,
): Promise<ColumnMeta[]> {
  const result = await conn.query(`DESCRIBE ${quoteIdent(tableName)}`)
  const { rows } = arrowTableToRows(result)
  return rows.map((r) => ({
    name: String(r.column_name ?? ''),
    type: String(r.column_type ?? 'VARCHAR'),
  }))
}

async function countTableRows(
  conn: duckdb.AsyncDuckDBConnection,
  tableName: string,
): Promise<number> {
  const result = await conn.query(
    `SELECT COUNT(*) AS cnt FROM ${quoteIdent(tableName)}`,
  )
  const { rows } = arrowTableToRows(result)
  return Number(rows[0]?.cnt ?? 0)
}

export async function loadFileToTable(
  file: File,
  customTableName?: string,
): Promise<DuckDBTableInfo> {
  const { db, conn } = await getConnection()
  const tableName = sanitizeTableName(customTableName ?? file.name)
  const lowerName = file.name.toLowerCase()
  const quotedTable = quoteIdent(tableName)

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv')) {
    const buffer = new Uint8Array(await file.arrayBuffer())
    const virtualPath = `${tableName}_${Date.now()}.csv`
    await db.registerFileBuffer(virtualPath, buffer)
    await conn.query(
      `CREATE OR REPLACE TABLE ${quotedTable} AS SELECT * FROM read_csv_auto('${virtualPath}', header=true)`,
    )
  } else if (lowerName.endsWith('.json')) {
    const text = await file.text()
    let parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed)) {
      if (parsed && typeof parsed === 'object') {
        const values = Object.values(parsed as Record<string, unknown>)
        const firstArr = values.find((v) => Array.isArray(v))
        parsed = firstArr ?? [parsed]
      } else {
        throw new Error('JSON file must contain an array of objects or an object.')
      }
    }
    const normalizedJson = JSON.stringify(parsed)
    const buffer = new TextEncoder().encode(normalizedJson)
    const virtualPath = `${tableName}_${Date.now()}.json`
    await db.registerFileBuffer(virtualPath, buffer)
    await conn.query(
      `CREATE OR REPLACE TABLE ${quotedTable} AS SELECT * FROM read_json_auto('${virtualPath}')`,
    )
  } else if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    const arrayBuffer = await file.arrayBuffer()
    const workbook = XLSX.read(arrayBuffer, { type: 'array' })
    const firstSheetName = workbook.SheetNames[0]
    if (!firstSheetName) {
      throw new Error('Excel workbook contains no sheets.')
    }
    const sheet = workbook.Sheets[firstSheetName]
    const csvText = XLSX.utils.sheet_to_csv(sheet)
    const buffer = new TextEncoder().encode(csvText)
    const virtualPath = `${tableName}_${Date.now()}.csv`
    await db.registerFileBuffer(virtualPath, buffer)
    await conn.query(
      `CREATE OR REPLACE TABLE ${quotedTable} AS SELECT * FROM read_csv_auto('${virtualPath}', header=true)`,
    )
  } else if (lowerName.endsWith('.parquet')) {
    const buffer = new Uint8Array(await file.arrayBuffer())
    const virtualPath = `${tableName}_${Date.now()}.parquet`
    await db.registerFileBuffer(virtualPath, buffer)
    await conn.query(
      `CREATE OR REPLACE TABLE ${quotedTable} AS SELECT * FROM read_parquet('${virtualPath}')`,
    )
  } else {
    throw new Error(
      `Unsupported file format "${file.name}". Supported formats: .csv, .xlsx, .xls, .json, .parquet.`,
    )
  }

  sourceFileMap.set(tableName, file.name)

  const [columns, rowCount] = await Promise.all([
    describeTableColumns(conn, tableName),
    countTableRows(conn, tableName),
  ])

  return {
    name: tableName,
    rowCount,
    columnCount: columns.length,
    columns,
    sourceFileName: file.name,
  }
}

export async function listTables(): Promise<DuckDBTableInfo[]> {
  const { conn } = await getConnection()
  const result = await conn.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'main' ORDER BY table_name`,
  )
  const { rows } = arrowTableToRows(result)

  // Keep user-facing base tables; hide internal __vN snapshot staging tables from the switcher
  const baseTableNames = rows
    .map((r) => String(r.table_name ?? ''))
    .filter((name) => name.length > 0 && !/__v\d+$/.test(name))

  const tables: DuckDBTableInfo[] = []
  for (const name of baseTableNames) {
    const [columns, rowCount] = await Promise.all([
      describeTableColumns(conn, name),
      countTableRows(conn, name),
    ])
    tables.push({
      name,
      rowCount,
      columnCount: columns.length,
      columns,
      sourceFileName: sourceFileMap.get(name),
    })
  }
  return tables
}

export async function queryRows(
  tableName: string,
  limit = 100_000,
  offset = 0,
): Promise<DuckDBQueryResult> {
  const { conn } = await getConnection()
  const startedAt = performance.now()
  const quoted = quoteIdent(tableName)

  const [columns, totalRows, dataArrow] = await Promise.all([
    describeTableColumns(conn, tableName),
    countTableRows(conn, tableName),
    conn.query(
      `SELECT * FROM ${quoted} LIMIT ${Math.max(1, Math.floor(limit))} OFFSET ${Math.max(0, Math.floor(offset))}`,
    ),
  ])

  const { rows } = arrowTableToRows(dataArrow)
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt))

  return {
    columns,
    rows,
    totalRows,
    durationMs,
  }
}

export async function executeSQL(sql: string): Promise<ExecuteSQLResult> {
  const { conn } = await getConnection()
  const trimmed = sql.trim()
  if (!trimmed) {
    throw new Error('SQL query cannot be empty.')
  }
  const startedAt = performance.now()
  const arrowResult = await conn.query(trimmed)
  const { columns, rows } = arrowTableToRows(arrowResult)
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt))

  return {
    columns,
    rows,
    rowCount: rows.length,
    durationMs,
  }
}

/**
 * Immutable Snapshot Creator (Never mutates original imported table)
 * Creates `${baseTable}__vN` from a SELECT transform query and returns the snapshot entry + query data.
 */
export async function createSnapshot(
  baseTable: string,
  transformSql: string,
  label: string,
): Promise<{
  snapshot: SnapshotEntry
  result: DuckDBQueryResult
}> {
  const { conn } = await getConnection()
  const cleanSql = transformSql.trim().replace(/;+\s*$/, '')
  if (!cleanSql) {
    throw new Error('Transform SQL cannot be empty.')
  }

  const nextVersion = (snapshotCounterMap.get(baseTable) ?? 0) + 1
  snapshotCounterMap.set(baseTable, nextVersion)
  const snapshotTableName = `${baseTable}__v${nextVersion}`

  const startedAt = performance.now()
  await conn.query(
    `CREATE OR REPLACE TABLE ${quoteIdent(snapshotTableName)} AS (${cleanSql})`,
  )
  const result = await queryRows(snapshotTableName)
  const totalDuration = Math.max(
    result.durationMs,
    Math.round(performance.now() - startedAt),
  )

  const snapshot: SnapshotEntry = {
    version: nextVersion,
    tableName: snapshotTableName,
    baseTable,
    label,
    sql: cleanSql,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  }

  return {
    snapshot,
    result: { ...result, durationMs: totalDuration },
  }
}

function maskPotentialPii(value: unknown): unknown {
  if (typeof value !== 'string') return value
  // Mask email addresses
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    const [local, domain] = value.trim().split('@')
    return `${local.slice(0, 1)}***@${domain}`
  }
  // Mask phone numbers / long digit identifiers (8+ digits)
  if (/(?:\+?\d[\d\s-]{7,}\d)/.test(value)) {
    const digits = value.replace(/\D/g, '')
    if (digits.length >= 8) {
      return `***-***-${digits.slice(-4)}`
    }
  }
  return value
}

/**
 * Strict Zero-Upload Schema Summary for Phase 3 Agents
 * Returns ONLY column names, DuckDB types, row count, and 5 locally masked sample rows.
 */
export async function getSchemaSummary(tableName: string): Promise<SchemaSummary> {
  const { columns, rows, totalRows } = await queryRows(tableName, 5, 0)
  const maskedSampleRows = rows.map((row) => {
    const masked: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(row)) {
      masked[key] = maskPotentialPii(val)
    }
    return masked
  })

  return {
    tableName,
    rowCount: totalRows,
    columnCount: columns.length,
    columns,
    maskedSampleRows,
  }
}
