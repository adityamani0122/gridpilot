/**
 * Phase 2 Stub — Local DuckDB-WASM Engine Client
 * Will manage singleton AsyncDuckDB initialization, CSV/XLSX/Parquet ingestion,
 * and zero-upload local SQL execution.
 */

export interface DuckDBTableInfo {
  name: string
  rowCount: number
  columns: Array<{ name: string; type: string }>
}

export interface DuckDBQueryResult {
  columns: string[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  durationMs: number
}

export async function initDuckDB(): Promise<void> {
  // Implemented in Phase 2
}

export async function loadFileIntoDuckDB(_file: File): Promise<DuckDBTableInfo> {
  throw new Error('DuckDB-WASM ingestion is scheduled for Phase 2.')
}

export async function runLocalQuery(_sql: string): Promise<DuckDBQueryResult> {
  throw new Error('DuckDB-WASM query execution is scheduled for Phase 2.')
}
