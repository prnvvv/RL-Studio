import { projectScopeHeaders } from './projectScope'
import { runExportUrl } from './studio'

export type RunExportFormat = 'jsonl' | 'json' | 'csv'

export interface RunExport {
  filename: string
  content: string
  mime: string
}

function parseNdjson(text: string): Array<Record<string, unknown>> {
  const records: Array<Record<string, unknown>> = []
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const parsed: unknown = JSON.parse(line)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('The export contains a record that is not an object.')
    }
    records.push(parsed as Record<string, unknown>)
  }
  return records
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return `"${text.replace(/"/g, '""')}"`
}

function toCsv(records: Array<Record<string, unknown>>): string {
  const keys = Array.from(new Set(records.flatMap((record) => Object.keys(record)))).sort()
  const lines = [keys.map(cell).join(',')]
  for (const record of records) lines.push(keys.map((key) => cell(record[key])).join(','))
  return lines.join('\n')
}

export async function fetchRunExport(
  runId: string,
  format: RunExportFormat,
  signal?: AbortSignal,
): Promise<RunExport> {
  const response = await fetch(runExportUrl(runId), {
    headers: { Accept: 'application/x-ndjson', ...projectScopeHeaders() },
    signal,
  })
  if (!response.ok) {
    throw new Error(`The run export could not be read (HTTP ${response.status}).`)
  }
  const text = await response.text()

  if (format === 'jsonl') {
    return { filename: `${runId}.jsonl`, content: text, mime: 'application/x-ndjson' }
  }

  const records = parseNdjson(text)
  if (format === 'json') {
    return {
      filename: `${runId}.json`,
      content: JSON.stringify(records, null, 2),
      mime: 'application/json',
    }
  }
  return { filename: `${runId}.csv`, content: toCsv(records), mime: 'text/csv' }
}

export function downloadRunExport(exported: RunExport): void {
  const blob = new Blob([exported.content], { type: exported.mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = exported.filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
