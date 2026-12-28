/**
 * Phase 2/3 Stub — Zero-Upload Local Column Profiler & PII Detector
 * Computes column statistics and PII risk flags locally without sending raw rows to any LLM.
 */

export type PiiKind = 'email' | 'phone' | 'ssn' | 'credit_card' | 'ip_address' | 'none'

export interface ColumnProfile {
  name: string
  inferredType: string
  nullCount: number
  nullPercent: number
  distinctCount: number
  piiDetected: PiiKind
  sampleMaskedValues: string[]
}

export interface TableProfile {
  tableName: string
  rowCount: number
  columnCount: number
  columns: ColumnProfile[]
  generatedAt: string
}

export async function profileLocalTable(_tableName: string): Promise<TableProfile> {
  throw new Error('Local DuckDB profiling is scheduled for Phase 2/3.')
}
