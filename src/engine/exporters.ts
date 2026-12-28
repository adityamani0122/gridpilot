/**
 * Phase 2/5 Stub — Local Data & Reproducible Recipe Exporters
 * Exports cleaned datasets (CSV/XLSX/Parquet) and deterministic SQL/JSON transformation recipes.
 */

export type ExportFormat = 'csv' | 'xlsx' | 'json' | 'sql_recipe'

export interface RecipeStep {
  id: string
  agent: string
  tool: string
  sql?: string
  description: string
  timestamp: string
}

export interface ExportRecipePayload {
  version: string
  tableName: string
  steps: RecipeStep[]
  createdAt: string
}

export function serializeRecipe(payload: ExportRecipePayload): string {
  return JSON.stringify(payload, null, 2)
}

export async function exportTableData(
  _tableName: string,
  _format: ExportFormat,
): Promise<Blob> {
  throw new Error('Local table export is scheduled for Phase 2/5.')
}
