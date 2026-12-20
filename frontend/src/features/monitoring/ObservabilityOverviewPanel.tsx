import { Link } from 'react-router-dom'
import { MonitoringPanel } from './MonitoringPanel'
import { ObservabilityQueryState } from './ObservabilityQueryState'
import { AlertTable, LogTable } from './ObservabilityTables'
import { HealthChecksPanel, ResourceCards } from './ObservabilityCards'
import { formatUtcStamp } from './observabilityPresentation'
import {
  useObservabilityOverview,
  useRunAlerts,
  useRunHealth,
  useRunResources,
} from './useObservabilityQueries'
import { monitoringPath } from './monitoringRoute'

export function ObservabilityOverviewPanel() {
  const overview = useObservabilityOverview(true)
  return (
    <MonitoringPanel
      title="Monitoring overview"
      icon="chart"
      description="The backend's current project-scoped activity. No values are synthesized for an empty scope."
    >
      <ObservabilityQueryState query={overview} staleSubject="Monitoring overview">
        {(data) => (
          <div className="obs-overview">
            <dl className="obs-summary-grid">
              <div>
                <dt>Project scope</dt>
                <dd className="obs-mono">{data.scope ?? 'Not set'}</dd>
              </div>
              <div>
                <dt>Active runs</dt>
                <dd>{data.active_runs.length}</dd>
              </div>
              <div>
                <dt>Recent alerts</dt>
                <dd>{data.recent_alerts.length}</dd>
              </div>
              <div>
                <dt>Recent log entries</dt>
                <dd>{data.recent_logs.length}</dd>
              </div>
            </dl>

            <div className="obs-overview__section">
              <h3>Active run health</h3>
              {data.active_runs.length === 0 ? (
                <p className="obs-hint">
                  No active studio session is registered for this project. Historical runs remain
                  available in the training catalog.
                </p>
              ) : (
                <ul className="obs-active-runs">
                  {data.active_runs.map((run) => (
                    <li key={run.run_id ?? run.session_id ?? 'active'}>
                      <Link
                        to={monitoringPath('overview', run.run_id)}
                        className="obs-link obs-mono"
                      >
                        {run.run_id ?? 'run id not recorded'}
                      </Link>
                      <span>{run.name ?? 'Unnamed session'}</span>
                      <span className="obs-muted">{run.status ?? 'status not recorded'}</span>
                      <span className="obs-muted">
                        {run.health === null
                          ? 'Health not available'
                          : `${run.health.status} · recorded ${formatUtcStamp(run.health.as_of)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="obs-overview__section">
              <h3>Recent alerts</h3>
              <AlertTable rows={data.recent_alerts} />
            </div>

            <div className="obs-overview__section">
              <h3>Recent log entries</h3>
              <LogTable rows={data.recent_logs} />
            </div>
          </div>
        )}
      </ObservabilityQueryState>
    </MonitoringPanel>
  )
}

export function RunObservabilityPanels({ runId }: { runId: string }) {
  const health = useRunHealth(runId, true)
  const resources = useRunResources(runId, true)
  const alerts = useRunAlerts(runId, { limit: 20 }, true)

  return (
    <>
      <MonitoringPanel
        title="Run health"
        icon="pulse"
        description="Derived from recorded alerts and the run's persisted lifecycle."
      >
        <HealthChecksPanel query={health} />
      </MonitoringPanel>

      <MonitoringPanel
        title="Resource snapshot"
        icon="layers"
        description="Latest persisted process sample. GPU values appear only when a sampler reported them."
      >
        <ResourceCards query={resources} />
      </MonitoringPanel>

      <MonitoringPanel
        title="Recent run alerts"
        icon="target"
        actions={
          <Link className="mon-link-action" to={monitoringPath('alerts', runId)}>
            Configure alerts →
          </Link>
        }
      >
        <ObservabilityQueryState
          query={alerts}
          isEmpty={(page) => page.items.length === 0}
          emptyTitle="No alerts for this run"
          emptyDescription="No configured rule has produced an alert for this run."
          staleSubject="Run alerts"
        >
          {(page) => <AlertTable rows={page.items.slice(0, 8)} />}
        </ObservabilityQueryState>
      </MonitoringPanel>
    </>
  )
}
