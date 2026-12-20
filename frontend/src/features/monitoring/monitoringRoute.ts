export function monitoringSearch(runId: string | null, incidentId?: string | null): string {
  const params = new URLSearchParams()
  if (runId !== null && runId.trim() !== '') params.set('runId', runId)
  if (incidentId !== null && incidentId !== undefined && incidentId.trim() !== '') {
    params.set('incidentId', incidentId)
  }
  const query = params.toString()
  return query === '' ? '' : `?${query}`
}

export type MonitoringTab =
  | 'overview'
  | 'events'
  | 'logs'
  | 'alerts'
  | 'diagnostics'
  | 'history'
  | 'verification'

const TAB_PATHS: Record<MonitoringTab, string> = {
  overview: '/monitoring',
  events: '/monitoring/events',
  logs: '/monitoring/logs',
  alerts: '/monitoring/alerts',
  diagnostics: '/monitoring/diagnostics',
  history: '/monitoring/history',
  verification: '/monitoring/verification',
}

export function monitoringPath(
  tab: MonitoringTab,
  runId: string | null,
  incidentId?: string | null,
): string {
  return `${TAB_PATHS[tab]}${monitoringSearch(runId, incidentId)}`
}
