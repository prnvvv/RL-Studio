export function monitoringSearch(runId: string | null, incidentId?: string | null): string {
  const params = new URLSearchParams()
  if (runId !== null && runId.trim() !== '') params.set('runId', runId)
  if (incidentId !== null && incidentId !== undefined && incidentId.trim() !== '') {
    params.set('incidentId', incidentId)
  }
  const query = params.toString()
  return query === '' ? '' : `?${query}`
}

export function monitoringPath(
  tab: 'overview' | 'events' | 'verification',
  runId: string | null,
  incidentId?: string | null,
): string {
  const base =
    tab === 'overview'
      ? '/monitoring'
      : tab === 'events'
        ? '/monitoring/events'
        : '/monitoring/verification'
  return `${base}${monitoringSearch(runId, incidentId)}`
}
