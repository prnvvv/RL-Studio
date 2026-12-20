import { useEffect, useMemo, useState } from 'react'
import { EmptyState } from '../../components/ui/EmptyState'
import { LineChart, type ChartSeries } from '../../components/charts/LineChart'
import { MonitoringPanel } from '../monitoring/MonitoringPanel'
import { analyzeCorrelations, movingAverage, type CorrelationRow } from './correlation'
import { createTrainingHistoryService, type RunMetrics } from '../../services/trainingHistory'

interface AnalyticsPanelProps {
  projectId: string | null
  runId: string | null
  metrics: RunMetrics | null
}

interface TrendPoint {
  runId: string
  value: number
}

function Scatter({ row }: { row: CorrelationRow }) {
  const width = 320
  const height = 160
  const padding = 28
  const points = row.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  if (points.length === 0)
    return <EmptyState title="No scatter data" description="No recorded values." />
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  return (
    <div className="th-scatter">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={row.label}>
        <line x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} />
        <line x1={padding} y1={padding} x2={padding} y2={height - padding} />
        {points.map((point, index) => (
          <circle
            key={index}
            cx={padding + ((point.x - minX) / spanX) * (width - padding * 2)}
            cy={height - padding - ((point.y - minY) / spanY) * (height - padding * 2)}
            r="3"
          />
        ))}
      </svg>
      <p className="sh-muted">{`${row.xLabel} → ${row.yLabel}`}</p>
    </div>
  )
}

export function AnalyticsPanel({ projectId, runId, metrics }: AnalyticsPanelProps) {
  const [trend, setTrend] = useState<TrendPoint[]>([])
  const rows = useMemo(() => analyzeCorrelations(metrics?.episodes ?? []), [metrics])
  const [scatterIndex, setScatterIndex] = useState(0)

  useEffect(() => {
    if (projectId === null) {
      setTrend([])
      return
    }
    const controller = new AbortController()
    const service = createTrainingHistoryService()
    void (async () => {
      const runs = await service.listRuns(
        projectId,
        { limit: 8, sort: 'recent' },
        controller.signal,
      )
      if (runs.state !== 'ok') return
      const values: TrendPoint[] = []
      for (const run of runs.data.items) {
        const detail = await service.getMetrics(projectId, run.run_id, 200, controller.signal)
        if (detail.state !== 'ok') continue
        const value =
          detail.data.final_metrics.mean_reward ?? detail.data.final_metrics.current_reward_avg
        if (typeof value === 'number' && Number.isFinite(value)) {
          values.push({ runId: run.run_id, value })
        }
      }
      if (!controller.signal.aborted) setTrend(values.reverse())
    })()
    return () => controller.abort()
  }, [projectId, runId])

  const trendSeries: ChartSeries[] =
    trend.length === 0
      ? []
      : [
          {
            id: 'trend',
            label: 'Moving mean reward (window 3)',
            points: movingAverage(
              trend.map((point) => point.value),
              3,
            ).map((value, index) => ({
              x: index + 1,
              y: value,
            })),
            lineStyle: 'solid',
            emphasis: true,
          },
        ]

  return (
    <>
      <MonitoringPanel
        title="Correlation analysis"
        icon="compare"
        description="Pearson correlations over this run's recorded episodes."
      >
        {rows.length === 0 ? (
          <EmptyState
            title="No recorded episodes"
            description="Correlations require recorded episode rewards."
          />
        ) : (
          <div className="th-analytics">
            <table className="th-correlation-table">
              <thead>
                <tr>
                  <th>Pair</th>
                  <th>r</th>
                  <th>View</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{row.coefficient === null ? '—' : row.coefficient.toFixed(3)}</td>
                    <td>
                      <button
                        type="button"
                        className="mon-link-action"
                        onClick={() => setScatterIndex(index)}
                      >
                        Plot
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Scatter row={rows[Math.min(scatterIndex, rows.length - 1)]} />
          </div>
        )}
      </MonitoringPanel>

      <MonitoringPanel
        title="Reward trend"
        icon="pulse"
        description="Moving average of recorded mean reward across this project's latest runs."
      >
        {trendSeries.length === 0 ? (
          <EmptyState
            title="No trend data"
            description="Recorded runs with mean reward are required for this trend."
          />
        ) : (
          <LineChart
            title="Project reward trend"
            series={trendSeries}
            xLabel="Run (oldest → newest)"
            yLabel="Mean reward"
          />
        )}
      </MonitoringPanel>
    </>
  )
}
