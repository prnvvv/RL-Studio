import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { LineChart } from '../components/charts/LineChart'
import { EmptyState } from '../components/ui/EmptyState'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { AnalyticsPanel } from '../features/trainingHistory/AnalyticsPanel'
import { rewardSeries, useRunMetrics } from '../features/trainingHistory/useRunMetrics'
import { createEvaluationService, type EvaluationService } from '../services/evaluation'
import { useServiceQuery } from '../hooks/useServiceQuery'
import { EvaluationPanel } from '../features/evaluation/EvaluationPanel'
import { reportsPath } from '../features/reports/ReportsTabs'
import '../features/monitoring/monitoring.css'
import '../features/reports/reports.css'
import '../features/trainingHistory/trainingHistory.css'

type ReportTab = 'glance' | 'details' | 'history'

const REPORT_TABS: Array<{ id: ReportTab; label: string }> = [
  { id: 'glance', label: 'At a glance' },
  { id: 'details', label: 'Details' },
  { id: 'history', label: 'History' },
]

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="mon-stat">
      <dt className="mon-stat__label">{label}</dt>
      <dd className="mon-stat__value">{value}</dd>
    </div>
  )
}

function ConnectedEvaluationSummary({
  incidentId,
  evaluationId,
}: {
  incidentId: string
  evaluationId: string
}) {
  const services = useMemo(() => createEvaluationService() as EvaluationService, [])
  const evaluation = useServiceQuery(
    () => services.getEvaluation(incidentId, evaluationId),
    [services, incidentId, evaluationId],
  )
  return (
    <EvaluationPanel
      evaluation={evaluation.state}
      onReload={evaluation.reload}
      presentation="dashboard"
    />
  )
}

export function ReportsSummaryPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<ReportTab>('glance')
  const evaluationParam = searchParams.get('evaluationId')
  const evaluationId =
    evaluationParam !== null && evaluationParam.trim() !== '' ? evaluationParam : null
  const incidentParam = searchParams.get('incidentId')
  const incidentForEval =
    incidentParam !== null && incidentParam.trim() !== '' ? incidentParam : null
  const evaluationConnected = incidentForEval !== null && evaluationId !== null

  const { run, detail, projectId } = selected
  const metrics = useRunMetrics(projectId, runId, run?.active ?? false)
  const ready = metrics.status === 'ready' && metrics.metrics?.run_id === runId
  const series = ready ? rewardSeries(metrics.metrics, runId ?? 'run') : []
  const final = run?.final_metrics

  const mean = typeof final?.mean_reward === 'number' ? final.mean_reward.toFixed(2) : '—'
  const best = typeof final?.best_reward === 'number' ? final.best_reward.toFixed(2) : '—'
  const success =
    typeof final?.success_rate === 'number' ? `${(final.success_rate * 100).toFixed(1)}%` : '—'
  const timesteps = run?.total_timesteps != null ? String(run.total_timesteps) : '—'
  const episodes = run?.total_episodes != null ? String(run.total_episodes) : '—'
  const duration =
    run?.duration_seconds != null && Number.isFinite(run.duration_seconds)
      ? `${run.duration_seconds.toFixed(0)}s`
      : '—'

  const verifications = detail?.verifications.length ?? 0
  const incidents = detail?.incidents.length ?? 0
  const recoveries = detail?.recoveries.length ?? 0

  return (
    <ReportsLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
      hasRuns={selected.runs.length > 0}
    >
      <div className="rp-tabs" role="tablist" aria-label="Report views">
        {REPORT_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`report-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`report-panel-${item.id}`}
            className="rp-tab"
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {run === null ? (
        <EmptyState
          title="No run selected"
          description="Choose a run from the header or open the History tab."
        />
      ) : (
        <div
          role="tabpanel"
          id={`report-panel-${tab}`}
          aria-labelledby={`report-tab-${tab}`}
          className="rp-tabpanel"
        >
          {tab === 'glance' ? (
            <>
              {run.active ? (
                <p className="sh-muted" style={{ marginTop: 0 }}>
                  This run is still in progress, so the report is a partial snapshot.
                </p>
              ) : null}
              <section className="mon-kpis" aria-label="Run summary">
                <dl className="mon-stats mon-stats--six">
                  <Kpi label="Status" value={run.status} />
                  <Kpi label="Mean Reward" value={mean} />
                  <Kpi label="Best Reward" value={best} />
                  <Kpi label="Success Rate" value={success} />
                  <Kpi label="Timesteps" value={timesteps} />
                  <Kpi label="Episodes / Duration" value={`${episodes} / ${duration}`} />
                </dl>
              </section>

              <MonitoringPanel
                title="Reward progression"
                icon="pulse"
                description="Training-time episode rewards for the selected run."
              >
                {series.length > 0 ? (
                  <LineChart
                    title={`Episode reward · ${run.run_id}`}
                    series={series}
                    xLabel="Training steps"
                    yLabel="Episode reward"
                  />
                ) : (
                  <EmptyState
                    title={
                      metrics.status === 'loading'
                        ? 'Loading episodes'
                        : 'No episode rewards recorded'
                    }
                    description={
                      metrics.status === 'loading'
                        ? 'Reading recorded episodes for this run.'
                        : 'No episode reward was recorded for this run.'
                    }
                  />
                )}
              </MonitoringPanel>
            </>
          ) : null}

          {tab === 'details' ? (
            <>
              <MonitoringPanel title="Audit status" icon="history">
                {run.active ? (
                  <p className="sh-muted" style={{ marginTop: 0 }}>
                    This run is still in progress, so the report is a partial snapshot.
                  </p>
                ) : null}
                <div className="rp-audit-strip" aria-label="Audit status summary">
                  <div className="rp-audit-strip__item">
                    <span className="rp-audit-strip__label">Verification</span>
                    <span className="rp-audit-strip__value">
                      {verifications === 0
                        ? 'Not run'
                        : `${verifications} record${verifications === 1 ? '' : 's'}`}
                    </span>
                  </div>
                  <div className="rp-audit-strip__item">
                    <span className="rp-audit-strip__label">Incidents</span>
                    <span className="rp-audit-strip__value">{incidents}</span>
                  </div>
                  <div className="rp-audit-strip__item">
                    <span className="rp-audit-strip__label">Recovery</span>
                    <span className="rp-audit-strip__value">
                      {recoveries === 0
                        ? 'None'
                        : `${recoveries} record${recoveries === 1 ? '' : 's'}`}
                    </span>
                  </div>
                  <Link
                    className="mon-link-action rp-audit-strip__link"
                    to={reportsPath('evaluations', runId)}
                  >
                    View details →
                  </Link>
                </div>
              </MonitoringPanel>
              {ready && metrics.metrics !== null ? (
                <AnalyticsPanel projectId={projectId} runId={runId} metrics={metrics.metrics} />
              ) : null}
            </>
          ) : null}

          {tab === 'history' ? (
            <MonitoringPanel
              title="Run history"
              icon="history"
              description="Recorded runs in this project, newest first."
            >
              {selected.runs.length === 0 ? (
                <EmptyState
                  title="No runs recorded"
                  description="This project has no recorded training runs yet."
                />
              ) : (
                <ul className="rp-run-list">
                  {selected.runs.map((item) => (
                    <li key={item.run_id}>
                      <Link to={reportsPath('summary', item.run_id)}>{item.run_id}</Link>
                      <span>{item.status}</span>
                      <span>{item.total_timesteps ?? '—'} steps</span>
                    </li>
                  ))}
                </ul>
              )}
              <Link className="mon-link-action" to={reportsPath('history', runId)}>
                Open the full run history →
              </Link>
            </MonitoringPanel>
          ) : null}
        </div>
      )}

      {evaluationConnected ? (
        <MonitoringPanel
          title="Recovery acceptance record"
          icon="compare"
          description="The recorded acceptance evaluation linked from a recovery."
        >
          <ConnectedEvaluationSummary incidentId={incidentForEval} evaluationId={evaluationId} />
        </MonitoringPanel>
      ) : null}
    </ReportsLayout>
  )
}
