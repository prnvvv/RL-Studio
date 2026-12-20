import { useState } from 'react'
import { AlertsConfigPanel } from '../features/monitoring/AlertsConfigPanel'
import { NoRunSelected } from '../features/monitoring/NoRunSelected'
import { ObservabilityPager } from '../features/monitoring/ObservabilityPager'
import { ObservabilityQueryState } from '../features/monitoring/ObservabilityQueryState'
import { AlertTable } from '../features/monitoring/ObservabilityTables'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import {
  useObservabilityService,
  useRunAlerts,
} from '../features/monitoring/useObservabilityQueries'
import type { ObservabilitySeverity } from '../schemas/observability'

const SEVERITIES: ObservabilitySeverity[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']
const PAGE_SIZE = 100

function RunAlerts({ runId }: { runId: string }) {
  const [severity, setSeverity] = useState<ObservabilitySeverity | ''>('')
  const [offset, setOffset] = useState(0)
  const query = useRunAlerts(
    runId,
    {
      severity: severity === '' ? undefined : severity,
      limit: PAGE_SIZE,
      offset,
    },
    true,
  )

  return (
    <MonitoringPanel
      title="Alert history"
      icon="target"
      actions={
        <label className="mon-filter obs-inline-filter">
          <span className="mon-filter__label">Severity</span>
          <select
            className="mon-filter__input"
            value={severity}
            onChange={(event) => {
              setSeverity(event.currentTarget.value as ObservabilitySeverity | '')
              setOffset(0)
            }}
          >
            <option value="">All severities</option>
            {SEVERITIES.map((value) => (
              <option key={value} value={value}>
                {value.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <ObservabilityQueryState
        query={query}
        isEmpty={(page) => page.items.length === 0}
        emptyTitle="No alerts recorded"
        emptyDescription="No configured rule has produced an alert for this run and filter."
        staleSubject="Alert history"
      >
        {(page) => (
          <>
            <AlertTable rows={page.items} />
            <ObservabilityPager
              total={page.total}
              limit={page.limit}
              offset={page.offset}
              onChange={setOffset}
            />
          </>
        )}
      </ObservabilityQueryState>
    </MonitoringPanel>
  )
}

function AlertsContent({ runId }: { runId: string | null }) {
  const service = useObservabilityService()
  return (
    <>
      <AlertsConfigPanel service={service} />
      {runId === null ? (
        <MonitoringPanel title="Alert history" icon="target">
          <NoRunSelected />
        </MonitoringPanel>
      ) : (
        <RunAlerts runId={runId} />
      )}
    </>
  )
}

export function MonitoringAlertsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  return (
    <MonitoringLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
    >
      <AlertsContent runId={runId} />
    </MonitoringLayout>
  )
}
