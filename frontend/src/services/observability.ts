/**
 * Observability domain service.
 *
 * All reads are project-scoped by the central client (`X-Project-ID`). A
 * failed or malformed response never becomes an empty dataset: callers receive
 * the shared `ServiceResult` contract and render an explicit state.
 */
import { api } from './client'
import type { ServiceResult } from './types'
import { serviceError } from './types'
import {
  parseAlert,
  parseConfiguration,
  parseDiagnostic,
  parseHealth,
  parseLog,
  parseOverview,
  parsePage,
  parseResource,
  parseRule,
  parseTrend,
  parseDecision,
  type AlertRecord,
  type AlertRule,
  type ConfigurationComparison,
  type DecisionRecord,
  type DiagnosticReport,
  type HealthSnapshot,
  type LogRecord,
  type MonitoringOverview,
  type ObservabilityPage,
  type ObservabilitySeverity,
  type ResourceSample,
  type TrendSnapshot,
} from '../schemas/observability'

const UNEXPECTED = 'The service returned an unexpected response.'
const seg = encodeURIComponent

type ApiClientLike = Pick<typeof api, 'get' | 'post' | 'patch' | 'del'>

export interface LogQuery {
  severity?: ObservabilitySeverity
  runId?: string
  experimentId?: string
  component?: string
  eventType?: string
  q?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface AlertQuery {
  severity?: ObservabilitySeverity
  limit?: number
  offset?: number
}

export interface ResourceQuery {
  limit?: number
  offset?: number
}

export interface DecisionQuery {
  episode?: number
  source?: 'agent' | 'human'
  limit?: number
  offset?: number
}

export interface AlertRuleInput {
  rule_id?: string
  name: string
  metric: string
  comparator: AlertRule['comparator']
  threshold: number
  severity: ObservabilitySeverity
  window: number
  cooldown_seconds: number
  enabled: boolean
  description: string
}

export interface AlertRuleList {
  total: number
  items: AlertRule[]
}

export interface ObservabilityService {
  overview(signal?: AbortSignal): Promise<ServiceResult<MonitoringOverview>>
  logs(query?: LogQuery, signal?: AbortSignal): Promise<ServiceResult<ObservabilityPage<LogRecord>>>
  log(logId: string, signal?: AbortSignal): Promise<ServiceResult<LogRecord>>
  rules(signal?: AbortSignal): Promise<ServiceResult<AlertRuleList>>
  saveRule(payload: AlertRuleInput, signal?: AbortSignal): Promise<ServiceResult<AlertRule>>
  setRuleEnabled(
    ruleId: string,
    enabled: boolean,
    signal?: AbortSignal,
  ): Promise<ServiceResult<AlertRule>>
  deleteRule(ruleId: string, signal?: AbortSignal): Promise<ServiceResult<string>>
  health(runId: string, signal?: AbortSignal): Promise<ServiceResult<HealthSnapshot>>
  alerts(
    runId: string,
    query?: AlertQuery,
    signal?: AbortSignal,
  ): Promise<ServiceResult<ObservabilityPage<AlertRecord>>>
  resources(
    runId: string,
    query?: ResourceQuery,
    signal?: AbortSignal,
  ): Promise<ServiceResult<ObservabilityPage<ResourceSample>>>
  diagnostics(
    runId: string,
    query?: AlertQuery,
    signal?: AbortSignal,
  ): Promise<ServiceResult<ObservabilityPage<DiagnosticReport>>>
  configuration(
    runId: string,
    signal?: AbortSignal,
  ): Promise<ServiceResult<ConfigurationComparison>>
  trend(runId: string, limit?: number, signal?: AbortSignal): Promise<ServiceResult<TrendSnapshot>>
  decisions(
    runId: string,
    query?: DecisionQuery,
    signal?: AbortSignal,
  ): Promise<ServiceResult<ObservabilityPage<DecisionRecord>>>
}

function queryString(entries: Array<[string, string | number | undefined]>): string {
  const params = new URLSearchParams()
  for (const [key, value] of entries) {
    if (value === undefined) continue
    const text = String(value).trim()
    if (text === '') continue
    params.set(key, text)
  }
  const out = params.toString()
  return out === '' ? '' : `?${out}`
}

async function parseResult<T>(
  response: Promise<ServiceResult<unknown>>,
  parse: (value: unknown) => T | null,
): Promise<ServiceResult<T>> {
  const result = await response
  if (result.state === 'error') return result
  const parsed = parse(result.data)
  return parsed === null ? serviceError('unexpected', UNEXPECTED) : { state: 'ok', data: parsed }
}

function parseRuleList(value: unknown): AlertRuleList | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (typeof r.total !== 'number' || !Array.isArray(r.items)) return null
  const rules = r.items.map(parseRule)
  if (rules.some((item) => item === null)) return null
  return { total: r.total, items: rules as AlertRule[] }
}

function parseWrapped<T>(
  key: string,
  parse: (value: unknown) => T | null,
): (value: unknown) => T | null {
  return (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    return parse((value as Record<string, unknown>)[key])
  }
}

export function createObservabilityService(client: ApiClientLike = api): ObservabilityService {
  const base = '/api/v1/monitoring'
  const run = (runId: string) => `${base}/runs/${seg(runId)}`

  return {
    overview(signal) {
      return parseResult(client.get<unknown>(`${base}/overview`, { signal }), parseOverview)
    },
    logs(query = {}, signal) {
      const qs = queryString([
        ['severity', query.severity],
        ['run_id', query.runId],
        ['experiment_id', query.experimentId],
        ['component', query.component],
        ['event_type', query.eventType],
        ['q', query.q],
        ['from_timestamp', query.from],
        ['to_timestamp', query.to],
        ['limit', query.limit],
        ['offset', query.offset],
      ])
      return parseResult(client.get<unknown>(`${base}/logs${qs}`, { signal }), (value) =>
        parsePage(value, parseLog),
      )
    },
    log(logId, signal) {
      return parseResult(
        client.get<unknown>(`${base}/logs/${seg(logId)}`, { signal }),
        parseWrapped('log', parseLog),
      )
    },
    rules(signal) {
      return parseResult(client.get<unknown>(`${base}/rules`, { signal }), parseRuleList)
    },
    saveRule(payload, signal) {
      const body = {
        ...(payload.rule_id ? { rule_id: payload.rule_id } : {}),
        name: payload.name,
        metric: payload.metric,
        comparator: payload.comparator,
        threshold: payload.threshold,
        severity: payload.severity,
        window: payload.window,
        cooldown_seconds: payload.cooldown_seconds,
        enabled: payload.enabled,
        description: payload.description,
      }
      const request = payload.rule_id
        ? client.patch<unknown>(`${base}/rules/${seg(payload.rule_id)}`, { jsonBody: body, signal })
        : client.post<unknown>(`${base}/rules`, { jsonBody: body, signal })
      return parseResult(request, parseWrapped('rule', parseRule))
    },
    async setRuleEnabled(ruleId, enabled, signal) {
      return parseResult(
        client.patch<unknown>(`${base}/rules/${seg(ruleId)}/enabled`, {
          jsonBody: { enabled },
          signal,
        }),
        parseWrapped('rule', parseRule),
      )
    },
    async deleteRule(ruleId, signal) {
      return parseResult(
        client.del<unknown>(`${base}/rules/${seg(ruleId)}`, { signal }),
        (value) => {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
          const deleted = (value as Record<string, unknown>).deleted
          return typeof deleted === 'string' && deleted !== '' ? deleted : null
        },
      )
    },
    health(runId, signal) {
      return parseResult(client.get<unknown>(`${run(runId)}/health`, { signal }), parseHealth)
    },
    alerts(runId, query = {}, signal) {
      const qs = queryString([
        ['severity', query.severity],
        ['limit', query.limit],
        ['offset', query.offset],
      ])
      return parseResult(client.get<unknown>(`${run(runId)}/alerts${qs}`, { signal }), (value) =>
        parsePage(value, parseAlert),
      )
    },
    resources(runId, query = {}, signal) {
      const qs = queryString([
        ['limit', query.limit],
        ['offset', query.offset],
      ])
      return parseResult(client.get<unknown>(`${run(runId)}/resources${qs}`, { signal }), (value) =>
        parsePage(value, parseResource),
      )
    },
    diagnostics(runId, query = {}, signal) {
      const qs = queryString([
        ['severity', query.severity],
        ['limit', query.limit],
        ['offset', query.offset],
      ])
      return parseResult(
        client.get<unknown>(`${run(runId)}/diagnostics${qs}`, { signal }),
        (value) => parsePage(value, parseDiagnostic),
      )
    },
    configuration(runId, signal) {
      return parseResult(
        client.get<unknown>(`${run(runId)}/configuration`, { signal }),
        parseConfiguration,
      )
    },
    trend(runId, limit, signal) {
      const qs = queryString([['limit', limit]])
      return parseResult(client.get<unknown>(`${run(runId)}/trend${qs}`, { signal }), parseTrend)
    },
    decisions(runId, query = {}, signal) {
      const qs = queryString([
        ['episode', query.episode],
        ['source', query.source],
        ['limit', query.limit],
        ['offset', query.offset],
      ])
      return parseResult(client.get<unknown>(`${run(runId)}/decisions${qs}`, { signal }), (value) =>
        parsePage(value, parseDecision),
      )
    },
  }
}
