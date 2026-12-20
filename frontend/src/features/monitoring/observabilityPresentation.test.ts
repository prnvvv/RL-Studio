import { describe, expect, it } from 'vitest'
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatPercentValue,
  formatUtcStamp,
} from './observabilityPresentation'

describe('observability presentation', () => {
  it('distinguishes already-percent values from fractions', () => {
    expect(formatPercentValue(12.5)).toBe('12.5%')
    expect(formatPercent(0.125)).toBe('12.5%')
    expect(formatPercentValue(null)).toBe('Not available')
  })

  it('formats bytes and numeric metrics without inventing values', () => {
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(null)).toBe('Not available')
    expect(formatNumber(1.23456, 3)).toBe('1.235')
  })

  it('formats valid timestamps in UTC and rejects invalid ones', () => {
    expect(formatUtcStamp('2026-01-02T03:04:05Z')).toBe('2026-01-02 03:04:05Z')
    expect(formatUtcStamp(null)).toBe('Not recorded')
    expect(formatUtcStamp('not-a-date')).toBe('Not recorded')
  })
})
