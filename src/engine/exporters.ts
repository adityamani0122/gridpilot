import * as XLSX from 'xlsx'
import { queryRows } from './duckdbClient'
import type { DiscrepancyItem } from '../runtime/opBus'

/**
 * Local Browser Export Center (Phase 5)
 * - 100% browser-local downloads (0 server/cloud calls)
 * - Supports RFC-4180 CSV, formatted XLSX, Multi-Sheet Audit Workbook, SQL Pipeline, and JSON Recipe
 */

export type ExportFormat = 'csv' | 'xlsx' | 'audit_workbook' | 'sql_recipe' | 'json'

function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return cleaned || 'gridpilot_data'
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (
    str.includes(',') ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r')
  ) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function buildCsvString(
  columns: string[],
  rows: Array<Record<string, unknown>>,
): string {
  const headerLine = columns.map((c) => escapeCsvCell(c)).join(',')
  const bodyLines = rows.map((row) =>
    columns.map((col) => escapeCsvCell(row[col])).join(','),
  )
  return [headerLine, ...bodyLines].join('\r\n')
}

function autoFitSheetColumns(
  sheet: XLSX.WorkSheet,
  columns: string[],
  rows: Array<Record<string, unknown>>,
): void {
  const sample = rows.slice(0, 100)
  sheet['!cols'] = columns.map((col) => {
    let maxLen = col.length + 2
    for (const r of sample) {
      const len = String(r[col] ?? '').length
      if (len > maxLen) maxLen = len
    }
    return { wch: Math.min(48, Math.max(10, maxLen + 2)) }
  })
}

async function resolveTableData(
  physicalTableName: string,
  fallback?: { columns: string[]; rows: Array<Record<string, unknown>> },
): Promise<{ columns: string[]; rows: Array<Record<string, unknown>> }> {
  if (physicalTableName) {
    try {
      const res = await queryRows(physicalTableName)
      return {
        columns: res.columns.map((c) => c.name),
        rows: res.rows,
      }
    } catch {
      if (fallback) return fallback
      throw new Error(`Could not query local table "${physicalTableName}" for export.`)
    }
  }
  if (fallback) return fallback
  throw new Error('No table available to export.')
}

export async function exportTableToCSV(
  physicalTableName: string,
  exportBaseName?: string,
  fallback?: { columns: string[]; rows: Array<Record<string, unknown>> },
): Promise<{ filename: string; rowCount: number }> {
  const { columns, rows } = await resolveTableData(physicalTableName, fallback)
  const csv = buildCsvString(columns, rows)
  const filename = `${sanitizeFilename(exportBaseName ?? physicalTableName)}_cleaned.csv`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  triggerBrowserDownload(blob, filename)
  return { filename, rowCount: rows.length }
}

export async function exportTableToXLSX(
  physicalTableName: string,
  exportBaseName?: string,
  fallback?: { columns: string[]; rows: Array<Record<string, unknown>> },
): Promise<{ filename: string; rowCount: number }> {
  const { columns, rows } = await resolveTableData(physicalTableName, fallback)
  const sheet = XLSX.utils.json_to_sheet(rows, { header: columns })
  autoFitSheetColumns(sheet, columns, rows)

  const wb = XLSX.utils.book_new()
  const sheetName = sanitizeFilename(exportBaseName ?? physicalTableName).slice(0, 31)
  XLSX.utils.book_append_sheet(wb, sheet, sheetName || 'Cleaned_Data')

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  const filename = `${sanitizeFilename(exportBaseName ?? physicalTableName)}_cleaned.xlsx`
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  triggerBrowserDownload(blob, filename)
  return { filename, rowCount: rows.length }
}

export async function exportAuditWorkbookXLSX(options: {
  cleanedPhysicalTable: string
  cleanedBaseName: string
  reconciliationTable?: string
  discrepancies: DiscrepancyItem[]
}): Promise<{ filename: string; sheetCount: number }> {
  const wb = XLSX.utils.book_new()
  let sheetCount = 0

  // Sheet 1: Cleaned_Data
  if (options.cleanedPhysicalTable) {
    const cleaned = await resolveTableData(options.cleanedPhysicalTable)
    const cleanedSheet = XLSX.utils.json_to_sheet(cleaned.rows, {
      header: cleaned.columns,
    })
    autoFitSheetColumns(cleanedSheet, cleaned.columns, cleaned.rows)
    XLSX.utils.book_append_sheet(wb, cleanedSheet, 'Cleaned_Data')
    sheetCount += 1
  }

  // Sheet 2: Reconciliation_Audit
  const recTable = options.reconciliationTable ?? 'reconciliation_audit'
  try {
    const rec = await queryRows(recTable)
    const recCols = rec.columns.map((c) => c.name)
    const recSheet = XLSX.utils.json_to_sheet(rec.rows, { header: recCols })
    autoFitSheetColumns(recSheet, recCols, rec.rows)
    XLSX.utils.book_append_sheet(wb, recSheet, 'Reconciliation_Audit')
    sheetCount += 1
  } catch {
    // Skip if reconciliation_audit hasn't been materialized
  }

  // Sheet 3: Discrepancies
  const discCols = [
    'key',
    'category',
    'status',
    'severity',
    'table',
    'row_index',
    'expected_amount',
    'settled_amount',
    'variance',
    'metric',
    'reason',
  ]
  const discRows: Array<Record<string, unknown>> = options.discrepancies.map((d) => ({
    key: d.keyLabel,
    category: d.category,
    status: d.statusLabel,
    severity: d.severity,
    table: d.tableName,
    row_index: d.rowIndex,
    expected_amount: d.leftAmount ?? '',
    settled_amount: d.rightAmount ?? '',
    variance: d.variance ?? '',
    metric: d.metricLabel ?? '',
    reason: d.reason,
  }))
  const discSheet = XLSX.utils.json_to_sheet(discRows, { header: discCols })
  autoFitSheetColumns(discSheet, discCols, discRows)
  XLSX.utils.book_append_sheet(wb, discSheet, 'Discrepancies')
  sheetCount += 1

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  const filename = `${sanitizeFilename(options.cleanedBaseName || 'gridpilot')}_audit_workbook.xlsx`
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  triggerBrowserDownload(blob, filename)
  return { filename, sheetCount }
}

export function exportRecipeSQL(
  sqlContent: string,
  tableName?: string,
): { filename: string } {
  const filename = `${sanitizeFilename(tableName || 'gridpilot')}_pipeline.sql`
  const blob = new Blob([sqlContent], { type: 'text/sql;charset=utf-8;' })
  triggerBrowserDownload(blob, filename)
  return { filename }
}

export function exportRecipeJSON(jsonContent: string): { filename: string } {
  const filename = 'gridpilot_audit_recipe.json'
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' })
  triggerBrowserDownload(blob, filename)
  return { filename }
}
