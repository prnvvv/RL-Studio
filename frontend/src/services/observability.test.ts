import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AlertRule, LogRecord } from '../schemas/observability'
import { createObservabilityService } from './observability'

afterEach(() => vi.unstubAllGlobals())

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const timestamp = new Date('2026-01-02T03:04:05Z').toISOString()

const log: LogRecord = {
  log_id: 'log_1',
  project_id: 'prj_a',
  run_id: 'run_1',
  experiment_id: null,
  timestamp,
  severity: 'INFO',
  component: 'TRAINING',
  event_type: 'episode_end',
  message: 'Episode finished',
  details: { episode: 1 },
  stack_trace: null,
  correlation_id: 'run:run_1',
}

const rule: AlertRule = {
  rule_id: 'rule_1',
  project_id: 'prj_a',
  name: 'Reward drop',
  metric: 'reward_drop_fraction',
  comparator: 'drop_fraction',
  threshold: 0.35,
  severity: 'WARNING',
  window: 6,
  cooldown_seconds: 300,
  enabled: true,
  description: '',
  default: false,
}

describe('observability service', () => {
  it('sends log filters and parses a page without inventing records', async () => {
    const fetchSpy = vi.fn(async (_input: unknown) =>
      jsonResponse(200, { total: 1, limit: 100, offset: 20, items: [log] }),
    )
    vi.stubGlobal('fetch', fetchSpy)

    const result = await createObservabilityService().logs({
      severity: 'INFO',
      runId: 'run 1',
      component: 'TRAINING',
      q: 'episode',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-03T00:00:00.000Z',
      limit: 100,
      offset: 20,
    })

    expect(result.state).toBe('ok')
    if (result.state === 'ok') {
      expect(result.data.total).toBe(1)
      expect(result.data.items[0].log_id).toBe('log_1')
    }
    const url = new URL(String(fetchSpy.mock.calls[0][0]), 'http://x')
    expect(url.pathname).toBe('/api/v1/monitoring/logs')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      severity: 'INFO',
      run_id: 'run 1',
      component: 'TRAINING',
      q: 'episode',
      from_timestamp: '2026-01-01T00:00:00.000Z',
      to_timestamp: '2026-01-03T00:00:00.000Z',
      limit: '100',
      offset: '20',
    })
  })

  it('rejects an unexpected payload instead of returning an empty dataset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(200, { items: 'not-a-page' })),
    )
    const result = await createObservabilityService().logs()
    expect(result.state).toBe('error')
    if (result.state === 'error') expect(result.error.kind).toBe('unexpected')
  })

  it('preserves honest GPU unavailability in resource samples', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, {
          total: 1,
          limit: 200,
          offset: 0,
          items: [
            {
              sample_id: 'sample_1',
              run_id: 'run_1',
              timestamp,
              cpu: { percent: 12.5, unit: 'percent', basis: 'process' },
              memory: {
                percent: 30,
                unit: 'percent',
                used_bytes: 1024,
                total_bytes: 4096,
                basis: 'system',
              },
              gpu: {
                available: false,
                count: 0,
                utilization_percent: null,
                memory_percent: null,
                unit: 'percent',
              },
              source: 'psutil',
              metadata: { reason: 'unavailable' },
            },
          ],
        }),
      ),
    )
    const result = await createObservabilityService().resources('run_1')
    expect(result.state).toBe('ok')
    if (result.state === 'ok') {
      expect(result.data.items[0].cpu.percent).toBe(12.5)
      expect(result.data.items[0].gpu.available).toBe(false)
      expect(result.data.items[0].gpu.utilization_percent).toBeNull()
    }
  })

  it('creates, updates, enables and deletes project-scoped rules', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(201, { rule }))
      .mockResolvedValueOnce(jsonResponse(200, { rule: { ...rule, enabled: false } }))
      .mockResolvedValueOnce(jsonResponse(200, { rule }))
      .mockResolvedValueOnce(jsonResponse(200, { deleted: 'rule_1' }))
    vi.stubGlobal('fetch', fetchSpy)
    const service = createObservabilityService()

    const created = await service.saveRule({
      name: rule.name,
      metric: rule.metric,
      comparator: rule.comparator,
      threshold: rule.threshold,
      severity: rule.severity,
      window: rule.window,
      cooldown_seconds: rule.cooldown_seconds,
      enabled: true,
      description: '',
    })
    expect(created.state).toBe('ok')

    const updated = await service.saveRule({
      ...rule,
      rule_id: 'rule_1',
      enabled: false,
    })
    expect(updated.state).toBe('ok')
    if (updated.state === 'ok') expect(updated.data.enabled).toBe(false)

    const enabled = await service.setRuleEnabled('rule_1', true)
    expect(enabled.state).toBe('ok')

    const deleted = await service.deleteRule('rule_1')
    expect(deleted.state).toBe('ok')
    if (deleted.state === 'ok') expect(deleted.data).toBe('rule_1')

    const methods = fetchSpy.mock.calls.map((call) => (call[1] as RequestInit).method)
    expect(methods).toEqual(['POST', 'PATCH', 'PATCH', 'DELETE'])
    const updateUrl = new URL(String(fetchSpy.mock.calls[1][0]), 'http://x')
    expect(updateUrl.pathname).toBe('/api/v1/monitoring/rules/rule_1')
    const enableUrl = new URL(String(fetchSpy.mock.calls[2][0]), 'http://x')
    expect(enableUrl.pathname).toBe('/api/v1/monitoring/rules/rule_1/enabled')
  })

  it('maps an unavailable backend to a stable error result', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(503, { error: { code: 'unavailable', message: 'not ready' } }),
      ),
    )
    const result = await createObservabilityService().overview()
    expect(result.state).toBe('error')
    if (result.state === 'error') {
      expect(result.error.kind).toBe('unavailable')
      expect(result.error.message).not.toContain('not ready')
    }
  })

  it('parses a project overview built from real recorded records', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, {
          scope: 'prj_a',
          active_runs: [],
          health: null,
          recent_alerts: [],
          recent_logs: [log],
        }),
      ),
    )
    const result = await createObservabilityService().overview()
    expect(result.state).toBe('ok')
    if (result.state === 'ok') {
      expect(result.data.scope).toBe('prj_a')
      expect(result.data.active_runs).toEqual([])
      expect(result.data.recent_logs[0].message).toBe('Episode finished')
    }
  })
})
