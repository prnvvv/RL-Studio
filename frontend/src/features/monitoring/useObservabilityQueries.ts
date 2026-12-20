import { useEffect, useMemo } from 'react'
import { useServiceQuery, type ServiceQuery } from '../../hooks/useServiceQuery'
import { createObservabilityService } from '../../services/observability'
import type { MonitoringOverview } from '../../schemas/observability'
import type {
  AlertQuery,
  DecisionQuery,
  LogQuery,
  ObservabilityService,
} from '../../services/observability'

const LIVE_REFRESH_MS = 15_000

/** Periodic, explicit refresh. It never infers backend state from a failed poll. */
export function useAutoRefresh(enabled: boolean, reload: () => void, intervalMs = LIVE_REFRESH_MS) {
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(reload, intervalMs)
    return () => window.clearInterval(timer)
  }, [enabled, intervalMs, reload])
}

function useService(): ObservabilityService {
  return useMemo(createObservabilityService, [])
}

export function useObservabilityOverview(live = true): ServiceQuery<MonitoringOverview> {
  const service = useService()
  const query = useServiceQuery((signal) => service.overview(signal), [service])
  useAutoRefresh(live, query.reload)
  return query
}

export function useObservabilityLogs(query: LogQuery) {
  const service = useService()
  return useServiceQuery(
    (signal) => service.logs(query, signal),
    [
      service,
      query.severity,
      query.runId,
      query.experimentId,
      query.component,
      query.eventType,
      query.q,
      query.from,
      query.to,
      query.limit,
      query.offset,
    ],
  )
}

export function useAlertRules() {
  const service = useService()
  return useServiceQuery((signal) => service.rules(signal), [service])
}

export function useRunHealth(runId: string, live = true) {
  const service = useService()
  const query = useServiceQuery((signal) => service.health(runId, signal), [service, runId])
  useAutoRefresh(live, query.reload)
  return query
}

export function useRunAlerts(runId: string, query: AlertQuery, live = true) {
  const service = useService()
  const result = useServiceQuery(
    (signal) => service.alerts(runId, query, signal),
    [service, runId, query.severity, query.limit, query.offset],
  )
  useAutoRefresh(live, result.reload)
  return result
}

export function useRunResources(runId: string, live = true) {
  const service = useService()
  const result = useServiceQuery(
    (signal) => service.resources(runId, { limit: 200 }, signal),
    [service, runId],
  )
  useAutoRefresh(live, result.reload)
  return result
}

export function useRunDiagnostics(runId: string, query: AlertQuery, live = true) {
  const service = useService()
  const result = useServiceQuery(
    (signal) => service.diagnostics(runId, query, signal),
    [service, runId, query.severity, query.limit, query.offset],
  )
  useAutoRefresh(live, result.reload)
  return result
}

export function useRunConfiguration(runId: string, live = true) {
  const service = useService()
  const result = useServiceQuery((signal) => service.configuration(runId, signal), [service, runId])
  useAutoRefresh(live, result.reload)
  return result
}

export function useRunTrend(runId: string, live = true) {
  const service = useService()
  const result = useServiceQuery((signal) => service.trend(runId, 500, signal), [service, runId])
  useAutoRefresh(live, result.reload)
  return result
}

export function useRunDecisions(runId: string, query: DecisionQuery, live = true) {
  const service = useService()
  const result = useServiceQuery(
    (signal) => service.decisions(runId, query, signal),
    [service, runId, query.episode, query.source, query.limit, query.offset],
  )
  useAutoRefresh(live, result.reload)
  return result
}

export function useObservabilityService(): ObservabilityService {
  return useService()
}
