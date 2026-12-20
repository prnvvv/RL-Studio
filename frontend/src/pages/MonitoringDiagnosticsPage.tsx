import { useState } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { LineChart, type ChartSeries } from '../components/charts/LineChart'
import { HealthChecksPanel, ResourceCards } from '../features/monitoring/ObservabilityCards'
import { ObservabilityPager } from '../features/monitoring/ObservabilityPager'
import { ObservabilityQueryState } from '../features/monitoring/ObservabilityQueryState'
import {
  ConfigurationDifferenceTable,
  DiagnosticTable,
} from '../features/monitoring/ObservabilityTables'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { NoRunSelected } from '../features/monitoring/NoRunSelected'
import {
  formatNumber,
  formatPercent,
  formatUtcStamp,
} from '../features/monitoring/observabilityPresentation'
import {
  useRunConfiguration,
  useRunDiagnostics,
  useRunHealth,
  useRunResources,
  useRunTrend,
} from '../features/monitoring/useObservabilityQueries'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import type { ObservabilitySeverity, ResourceSample } from '../schemas/observability'

const SEVERITIES: ObservabilitySeverity[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']
const PAGE_SIZE = 100

function resourceSeries(samples: ResourceSample[]): ChartSeries[] {
  const ordered = [...samples].reverse()
  const points = (pick: (sample: ResourceSample) => number | null) =>
    ordered.flatMap((sample, index) => {
      const value = pick(sample)
      return value === null ? [] : [{ x: index + 1, y: value }]
    })
  return [
    {
      id: 'cpu',
      label: 'CPU percent',
      points: points((sample) => sample.cpu.percent),
      lineStyle: 'solid',
      emphasis: true,
    },
    {
      id: 'memory',
      label: 'Memory percent',
      points: points((sample) => sample.memory.percent),
      lineStyle: 'dashed',
    },
  ]
}

function DiagnosticsContent({ runId }: { runId: string }) {
  const [live, setLive] = useState(true)
  const [severity, setSeverity] = useState<ObservabilitySeverity | ''>('')
  const [offset, setOffset] = useState(0)
  const health = useRunHealth(runId, live)
  const resources = useRunResources(runId, live)
  const trend = useRunTrend(runId, live)
  const diagnostics = useRunDiagnostics(
    runId,
    {
      severity: severity === '' ? undefined : severity,
      limit: PAGE_SIZE,
      offset,
    },
    live,
  )
  const configuration = useRunConfiguration(runId, live)

  return (
    <>
      <div className="obs-live-row">
        <label className="mon-toggle">
          <input
            type="checkbox"
            checked={live}
            onChange={(event) => setLive(event.currentTarget.checked)}
          />
          Refresh recorded data every 15 seconds
        </label>
        <span className="obs-muted">
          Refresh only re-reads backend records; it does not change training state.
        </span>
      </div>

      <div className="obs-two-column">
        <MonitoringPanel title="Health assessment" icon="pulse">
          <HealthChecksPanel query={health} />
        </MonitoringPanel>
        <MonitoringPanel title="Resource snapshot" icon="layers">
          <ResourceCards query={resources} />
        </MonitoringPanel>
      </div>

      <MonitoringPanel
        title="Resource history"
        icon="chart"
        description="Persisted process samples for this run, oldest to newest."
      >
        <ObservabilityQueryState
          query={resources}
          isEmpty={(page) => page.items.length === 0}
          emptyTitle="No resource samples"
          emptyDescription="Resource sampling starts when the studio session starts. No samples were persisted for this run."
          loadingRows={4}
          staleSubject="Resource history"
        >
          {(page) => (
            <>
              <LineChart
                title="CPU and memory percent by sample"
                series={resourceSeries(page.items)}
                xLabel="Sample number (oldest to newest)"
                yLabel="Percent"
                height={220}
              />
              <p className="obs-hint">
                {`${page.total} recorded sample${page.total === 1 ? '' : 's'} · latest ${formatUtcStamp(page.items[0]?.timestamp ?? null)}`}
              </p>
            </>
          )}
        </ObservabilityQueryState>
      </MonitoringPanel>

      <MonitoringPanel
        title="Reward trend assessment"
        icon="pulse"
        description="Episode rewards and moving average read from the run's trajectory store."
      >
        <ObservabilityQueryState
          query={trend}
          isEmpty={(snapshot) => snapshot.series.length === 0}
          emptyTitle="No episode rewards recorded"
          emptyDescription="This run has no persisted episode reward series. No trend is inferred."
          staleSubject="Reward trend"
        >
          {(snapshot) => (
            <>
              <dl className="obs-summary-grid">
                <div>
                  <dt>Assessment</dt>
                  <dd>{snapshot.assessment.replace(/_/g, ' ')}</dd>
                </div>
                <div>
                  <dt>Episodes</dt>
                  <dd>{snapshot.episodes}</dd>
                </div>
                <div>
                  <dt>Recent change</dt>
                  <dd>{formatPercent(snapshot.change_fraction)}</dd>
                </div>
                <div>
                  <dt>Volatility</dt>
                  <dd>{formatNumber(snapshot.volatility)}</dd>
                </div>
              </dl>
              <LineChart
                title="Episode reward and moving average"
                series={[
                  {
                    id: 'reward',
                    label: 'Episode reward',
                    points: snapshot.series.map((point) => ({ x: point.episode, y: point.reward })),
                    lineStyle: 'solid',
                    emphasis: true,
                  },
                  {
                    id: 'moving-average',
                    label: 'Moving average',
                    points: snapshot.series.map((point) => ({
                      x: point.episode,
                      y: point.moving_average,
                    })),
                    lineStyle: 'dashed',
                  },
                ]}
                xLabel="Episode"
                yLabel="Reward"
                height={240}
              />
              <p className="obs-hint">
                {`Backend thresholds: flat range ${formatNumber(snapshot.thresholds.flat_range, 3)}, decline fraction ${formatNumber(snapshot.thresholds.decline_fraction, 3)}.`}
              </p>
            </>
          )}
        </ObservabilityQueryState>
      </MonitoringPanel>

      <MonitoringPanel
        title="Diagnostic reports"
        icon="info"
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
          query={diagnostics}
          isEmpty={(page) => page.items.length === 0}
          emptyTitle="No diagnostics recorded"
          emptyDescription="No failure or degradation report was persisted for this run."
          staleSubject="Diagnostic reports"
        >
          {(page) => (
            <>
              <DiagnosticTable rows={page.items} />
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

      <MonitoringPanel
        title="Configuration comparison"
        icon="compare"
        description="Catalog snapshot versus the configuration persisted with the trajectory."
      >
        <ObservabilityQueryState query={configuration} staleSubject="Configuration comparison">
          {(comparison) =>
            comparison.available ? (
              <>
                <p className="obs-hint">
                  {`Environment version in the run: ${comparison.actual_environment_version ?? 'not recorded'}.`}
                </p>
                <ConfigurationDifferenceTable rows={comparison.differences} />
              </>
            ) : (
              <EmptyState
                title="No persisted configuration to compare"
                description="This run has no trajectory record or catalog snapshot, so no comparison is possible."
              />
            )
          }
        </ObservabilityQueryState>
      </MonitoringPanel>
    </>
  )
}

function DiagnosticsPageContent({ runId }: { runId: string | null }) {
  return (
    <MonitoringPanel title="Run diagnostics" icon="pulse">
      {runId === null ? <NoRunSelected /> : <DiagnosticsContent runId={runId} />}
    </MonitoringPanel>
  )
}

export function MonitoringDiagnosticsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  return (
    <MonitoringLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
    >
      <DiagnosticsPageContent runId={runId} />
    </MonitoringLayout>
  )
}
