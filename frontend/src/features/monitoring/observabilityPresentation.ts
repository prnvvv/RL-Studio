import type { ObservabilitySeverity } from '../../schemas/observability'
import { formatUtcDate, formatUtcTime } from '../../utils/datetime'

export function formatUtcStamp(value: string | null): string {
  if (value === null) return 'Not recorded'
  const date = formatUtcDate(value)
  const time = formatUtcTime(value)
  if (date === null || time === null) return 'Not recorded'
  return `${date} ${time}`
}

/** Formats a 0-1 fraction (for example `success_rate`) as a percentage. */
export function formatPercent(value: number | null, digits = 1): string {
  return value === null ? 'Not available' : `${(value * 100).toFixed(digits)}%`
}

/** Formats a value that the backend already reports in percent units. */
export function formatPercentValue(value: number | null, digits = 1): string {
  return value === null ? 'Not available' : `${value.toFixed(digits)}%`
}

export function formatBytes(value: number | null): string {
  if (value === null) return 'Not available'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  const digits = amount >= 10 || unit === 0 || Number.isInteger(amount) ? 0 : 1
  return `${amount.toFixed(digits)} ${units[unit]}`
}

export function formatNumber(value: number | null, digits = 2): string {
  return value === null ? 'Not available' : value.toFixed(digits)
}

export function severityLabel(value: ObservabilitySeverity | string): string {
  return value.toLowerCase()
}

export function isTerminalStatus(status: string): boolean {
  return ['healthy', 'critical', 'degraded', 'warning', 'unavailable'].includes(status)
}
