import { useMemo } from 'react'
import { EmptyState } from '../../components/ui/EmptyState'
import { LineChart, type ChartMarker, type ChartSeries } from '../../components/charts/LineChart'
import { MonitoringPanel } from './MonitoringPanel'
import { usePersistentState } from '../../hooks/usePersistentState'
import type { RunMetrics } from '../../services/trainingHistory'

interface AnomalyDetectorPanelProps {
  runId: string
  metrics: RunMetrics | null
}

const WINDOW = 8
const THRESHOLD = 2

function scores(metrics: RunMetrics | null): Array<{ x: number; y: number }> {
  if (metrics === null) return []
  const rewards = metrics.episodes
    .map((episode, index) => ({
      x: Number(episode.end_step ?? episode.episode ?? index + 1),
      y: episode.reward,
    }))
    .filter(
      (point): point is { x: number; y: number } =>
        typeof point.y === 'number' && Number.isFinite(point.x) && Number.isFinite(point.y),
    )
  return rewards.map((point, index) => {
    const history = rewards.slice(Math.max(0, index - WINDOW), index).map((item) => item.y)
    if (history.length < 3) return { x: point.x, y: 0 }
    const mean = history.reduce((sum, value) => sum + value, 0) / history.length
    const variance = history.reduce((sum, value) => sum + (value - mean) ** 2, 0) / history.length
    const deviation = Math.sqrt(variance) || 1
    return { x: point.x, y: Math.abs(point.y - mean) / deviation }
  })
}

export function AnomalyDetectorPanel({ runId, metrics }: AnomalyDetectorPanelProps) {
  const [enabled, setEnabled] = usePersistentState<boolean>(
    `rl-studio.anomalyDetector.${runId}`,
    false,
    (value): value is boolean => typeof value === 'boolean',
  )
  const points = useMemo(() => scores(metrics), [metrics])
  const flagged = points.filter((point) => point.y >= THRESHOLD)
  const series: ChartSeries[] = enabled
    ? [{ id: 'score', label: 'Anomaly score', points, lineStyle: 'solid', emphasis: true }]
    : []
  const markers: ChartMarker[] = enabled
    ? flagged.map((point) => ({ x: point.x, label: `score ${point.y.toFixed(1)}` }))
    : []

  return (
    <MonitoringPanel
      title="Anomaly detector"
      icon="pulse"
      description="Client-side rolling z-score over recorded episode rewards. Not the backend ML detector."
    >
      <div className="mon-kpis__head">
        <label className="mon-toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span>{enabled ? 'Detector on' : 'Detector off'}</span>
        </label>
        <p className="mon-hint">{`${flagged.length} point${flagged.length === 1 ? '' : 's'} above ${THRESHOLD}σ.`}</p>
      </div>
      {!enabled || points.length === 0 ? (
        <EmptyState
          title={enabled ? 'No recorded rewards' : 'Detector disabled'}
          description={
            enabled
              ? 'No recorded episode rewards exist for this run.'
              : 'Enable the detector to draw anomaly scores from recorded rewards.'
          }
        />
      ) : (
        <LineChart
          title={`Anomaly score · ${runId}`}
          series={series}
          markers={markers}
          xLabel="Training step"
          yLabel="Rolling z-score"
        />
      )}
    </MonitoringPanel>
  )
}
