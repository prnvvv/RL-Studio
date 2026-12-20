import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../components/ui/EmptyState'
import { UnavailableState } from '../components/ui/UnavailableState'
import { LineChart } from '../components/charts/LineChart'
import { AnomalyDetectorPanel } from '../features/monitoring/AnomalyDetectorPanel'
import { EventTimeline, type TimelineEvent } from '../features/monitoring/EventTimeline'
import { LiveStatsPanel, type LiveStatRow } from '../features/monitoring/LiveStatsPanel'
import { LiveConnectionStatus } from '../features/monitoring/LiveConnectionStatus'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { NoRunSelected } from '../features/monitoring/NoRunSelected'
import {
  ObservabilityOverviewPanel,
  RunObservabilityPanels,
} from '../features/monitoring/ObservabilityOverviewPanel'
import { RunLifecycleStatus } from '../features/monitoring/RunLifecycleStatus'
import { liveEventsToTimeline } from '../features/monitoring/eventPresentation'
import { monitoringPath } from '../features/monitoring/monitoringRoute'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { LiveEventsProvider, useLiveEventsContext } from '../contexts/LiveEventsContext'
import { useRunStatus } from '../hooks/useRunStatus'
import type { SelectedRun } from '../hooks/useSelectedRun'
import { reasonLabel, stamp } from '../features/trainingHistory/RunContextBar'
import { metricRows, rewardSeries, useRunMetrics } from '../features/trainingHistory/useRunMetrics'
import { createRunService } from '../services/runs'
import { formatUtcDate, formatUtcTime } from '../utils/datetime'

const liveStats: LiveStatRow[] = [
  { id: 'episode', label: 'Episode', kind: 'episode', value: null },
  { id: 'total-steps', label: 'Total Steps', kind: 'steps', value: null },
  { id: 'avg-reward', label: 'Average Reward', kind: 'reward', value: null },
  { id: 'success-rate', label: 'Success Rate', kind: 'success', value: null },
  { id: 'training-time', label: 'Training Time', kind: 'time', value: null },
]

function RunLifecycleSection({ runId }: { runId: string }) {
  const runService = useMemo(createRunService, [])
  const status = useRunStatus(runId, runService)

  return (
    <MonitoringPanel title="Run lifecycle" icon="lifecycle">
      <RunLifecycleStatus
        state={status.state}
        snapshotAsOf={status.lastUpdated}
        onRefresh={status.reload}
      />
    </MonitoringPanel>
  )
}

function CatalogLifecycleSection({ run }: { run: NonNullable<SelectedRun['run']> }) {
  const reason = reasonLabel(run)
  return (
    <MonitoringPanel title="Run lifecycle" icon="lifecycle">
      <dl className="th-bar__facts" aria-label="Recorded run lifecycle">
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`th-status th-status--${run.status}`}>{run.status}</span>
          </dd>
        </div>
        <div>
          <dt>Started</dt>
          <dd>{stamp(run.started_at)}</dd>
        </div>
        <div>
          <dt>Ended</dt>
          <dd>
            {run.finished_at === null
              ? run.active
                ? 'In progress'
                : 'Not recorded'
              : stamp(run.finished_at)}
          </dd>
        </div>
        {reason === null ? null : (
          <div>
            <dt>Reason</dt>
            <dd>{reason}</dd>
          </div>
        )}
        {run.error === null ? null : (
          <div>
            <dt>Error</dt>
            <dd>{run.error}</dd>
          </div>
        )}
      </dl>
    </MonitoringPanel>
  )
}

interface Correlation {
  id: string
  title: string
  timestep: number | null
  reward: number | null
}

function correlateEvent(event: TimelineEvent): Correlation {
  const raw = event.raw
  const record: Record<string, unknown> =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const timestep =
    typeof record.timestep === 'number' && Number.isFinite(record.timestep) ? record.timestep : null
  const reward =
    typeof record.actual_reward === 'number' && Number.isFinite(record.actual_reward)
      ? record.actual_reward
      : null
  return { id: event.id, title: event.title, timestep, reward }
}

interface OverviewProps {
  selected: SelectedRun
  runId: string | null
  incidentId: string | null
}

function OverviewContent({ selected, runId, incidentId }: OverviewProps) {
  const [correlated, setCorrelated] = useState<Correlation | null>(null)
  const live = useLiveEventsContext()
  const history = useRunMetrics(selected.projectId, runId, selected.run?.active ?? false)
  const historyReady =
    history.status === 'ready' && history.metrics !== null && history.metrics.run_id === runId
  const stats = historyReady
    ? metricRows(history.metrics, selected.run?.duration_seconds ?? null)
    : liveStats
  const series = historyReady ? rewardSeries(history.metrics, runId ?? 'run') : []
  const events = liveEventsToTimeline(live.events).slice(0, 8)
  const lastBatch =
    live.lastUpdated === null
      ? null
      : [formatUtcDate(live.lastUpdated), formatUtcTime(live.lastUpdated)]
          .filter((part): part is string => part !== null)
          .join(' ')
  const eventsPath = monitoringPath('events', runId, incidentId)
  const correlatedRows =
    correlated === null
      ? stats
      : stats.map((row) =>
          ['episode', 'steps', 'reward'].includes(row.kind) ? { ...row, correlated: true } : row,
        )
  const markers =
    correlated !== null && correlated.timestep !== null
      ? [{ x: correlated.timestep, label: `step ${correlated.timestep}` }]
      : []

  useEffect(() => setCorrelated(null), [runId])

  return (
    <>
      <LiveConnectionStatus state={live.connection} />

      {live.connection === 'disconnected' ? (
        <div className="mon-reconnect">
          <p role="status">
            {live.transportError ??
              'The live connection stopped after its bounded retry budget. Training status is unchanged; recorded values may be stale.'}
          </p>
          <button type="button" className="mon-button" onClick={live.retry}>
            Reconnect
          </button>
        </div>
      ) : null}

      <ObservabilityOverviewPanel />

      <section className="mon-kpis" aria-label="Live Stats">
        <div className="mon-kpis__head">
          <div>
            <h2 className="mon-kpis__title">Live Stats</h2>
            <p className="mon-kpis__meta">
              {historyReady
                ? 'Read from this run\u2019s persisted training record.'
                : 'No run metrics are loaded, so these values stay explicitly unavailable rather than being estimated from events.'}
            </p>
          </div>
        </div>
        <LiveStatsPanel rows={correlatedRows} />
      </section>

      <MonitoringPanel
        title="Comparison Charts"
        icon="pulse"
        description="Reward trend for the selected run."
      >
        <LineChart
          title="Reward versus training steps by run"
          series={series}
          markers={markers}
          xLabel="Training steps"
          yLabel="Episode reward"
        />
        {correlated === null ? null : (
          <p className="mon-correlation" role="status">
            {`Correlated event ${correlated.title}: ${correlated.timestep === null ? 'no recorded step' : `step ${correlated.timestep}`}${correlated.reward === null ? '' : ` · reward ${correlated.reward}`}.`}
          </p>
        )}
        <div style={{ marginTop: 'var(--space-3)' }}>
          {series.length > 0 ? (
            <p className="mon-hint">{`Episode rewards recorded for ${runId}. Baseline, faulty and recovered series need recorded evaluation records.`}</p>
          ) : (
            <UnavailableState
              title="No comparison series available"
              description="Baseline, faulty, and recovered series are drawn only from recorded evaluation and training metrics. No metrics series has been loaded."
              owner="Person 2 — RL engine (metrics) · Person 4 — evaluation records"
            />
          )}
        </div>
      </MonitoringPanel>

      <div className="mon-overview-grid">
        <MonitoringPanel
          title="Recent Events"
          icon="layers"
          actions={
            runId === null ? undefined : (
              <Link className="mon-link-action" to={eventsPath}>
                View all events →
              </Link>
            )
          }
          footer={
            runId === null ? undefined : (
              <span>
                {`Live window: ${live.events.length} event${live.events.length === 1 ? '' : 's'}`}
                {lastBatch === null ? ' · no batch received yet' : ` · last batch ${lastBatch}`}
              </span>
            )
          }
        >
          {runId === null ? (
            <NoRunSelected />
          ) : events.length === 0 ? (
            <EmptyState
              title="No events recorded for this scope"
              description="The backend replays its most recent events when the live connection opens. Nothing has been recorded for this run yet."
            />
          ) : (
            <EventTimeline
              events={events}
              compact
              selectedId={correlated?.id ?? null}
              onSelect={(event) => setCorrelated(correlateEvent(event))}
            />
          )}
        </MonitoringPanel>

        <AnomalyDetectorPanel
          runId={runId ?? 'run'}
          metrics={historyReady ? history.metrics : null}
        />

        {runId === null ? null : selected.run !== null ? (
          <CatalogLifecycleSection run={selected.run} />
        ) : selected.projectId !== null && selected.status === 'loading' ? null : (
          <RunLifecycleSection runId={runId} />
        )}
      </div>

      {runId === null ? null : (
        <div className="obs-overview-panels" aria-label="Observability summary">
          <RunObservabilityPanels runId={runId} />
        </div>
      )}
    </>
  )
}

export function MonitoringPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()

  return (
    <LiveEventsProvider runId={runId}>
      <MonitoringLayout
        selected={selected}
        runId={runId}
        incidentId={incidentId}
        onScope={onScope}
        onClearScope={onClearScope}
      >
        <OverviewContent selected={selected} runId={runId} incidentId={incidentId} />
      </MonitoringLayout>
    </LiveEventsProvider>
  )
}
