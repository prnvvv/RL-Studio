import { useCallback, useEffect, useMemo, useState } from 'react'
import { LineChart } from '../../components/charts/LineChart'
import type { ChartSeries } from '../../components/charts/LineChart'
import {
  createTrainingHistoryService,
  type RunComparison,
  type RunMetrics,
  type TrainingHistoryService,
  type TrainingRun,
} from '../../services/trainingHistory'

const MAX_RUNS = 6

type RunsState =
  | { state: 'loading' }
  | { state: 'ready'; runs: TrainingRun[] }
  | { state: 'error'; message: string }

type CompareState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; comparison: RunComparison; metrics: RunMetrics[] }
  | { state: 'error'; message: string }

function numeric(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function format(value: number | null | undefined, digits = 2): string {
  const n = numeric(value)
  return n === null ? '—' : n.toFixed(digits)
}

function delta(value: number | null | undefined, baseline: number | null | undefined): string {
  const current = numeric(value)
  const base = numeric(baseline)
  if (current === null || base === null) return '—'
  const diff = current - base
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`
}

function runLabel(run: TrainingRun): string {
  return run.name ?? run.experiment_name ?? run.run_id
}

function seriesFor(metrics: RunMetrics, run: TrainingRun): ChartSeries {
  const points = metrics.episodes
    .map((episode, index) => ({
      x: numeric(episode.end_step) ?? numeric(episode.episode) ?? index + 1,
      y: numeric(episode.reward),
    }))
    .filter((point): point is { x: number; y: number } => point.y !== null)
  return {
    id: metrics.run_id,
    label: runLabel(run),
    points,
    lineStyle: 'solid',
  }
}

interface Props {
  projectId: string
  service?: TrainingHistoryService
}

export function RunComparisonPanel({ projectId, service }: Props) {
  const api = useMemo(() => service ?? createTrainingHistoryService(), [service])
  const [runsState, setRunsState] = useState<RunsState>({ state: 'loading' })
  const [selected, setSelected] = useState<string[]>([])
  const [compareState, setCompareState] = useState<CompareState>({ state: 'idle' })

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const result = await api.listRuns(projectId, { limit: 50 }, signal)
      if (signal?.aborted) return
      setRunsState(
        result.state === 'ok'
          ? { state: 'ready', runs: result.data.items }
          : { state: 'error', message: result.error.message },
      )
    },
    [api, projectId],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  useEffect(() => {
    setSelected([])
    setCompareState({ state: 'idle' })
  }, [projectId])

  async function compare() {
    if (selected.length < 2) return
    setCompareState({ state: 'loading' })
    const result = await api.compare(projectId, selected)
    if (result.state === 'error') {
      setCompareState({ state: 'error', message: result.error.message })
      return
    }
    const metricResults = await Promise.all(
      result.data.runs.map((run) => api.getMetrics(projectId, run.run_id, 200)),
    )
    const metrics = metricResults.flatMap((entry) => (entry.state === 'ok' ? [entry.data] : []))
    setCompareState({ state: 'ready', comparison: result.data, metrics })
  }

  function toggle(runId: string) {
    setSelected((current) =>
      current.includes(runId)
        ? current.filter((id) => id !== runId)
        : current.length < MAX_RUNS
          ? [...current, runId]
          : current,
    )
  }

  const runs = runsState.state === 'ready' ? runsState.runs : []
  const baseline =
    compareState.state === 'ready' ? compareState.comparison.runs[0]?.final_metrics : undefined
  const series =
    compareState.state === 'ready'
      ? compareState.metrics.flatMap((metrics) => {
          const run = compareState.comparison.runs.find((item) => item.run_id === metrics.run_id)
          return run === undefined ? [] : [seriesFor(metrics, run)]
        })
      : []

  return (
    <div className="rc">
      <h3>Run comparison</h3>
      <p className="pw-card__lead">
        Select two to six recorded runs. Reward, steps and success rate are read from each run&apos;s
        persisted record; deltas are relative to the first selected run.
      </p>

      {runsState.state === 'loading' ? <p className="pw-note">Loading runs…</p> : null}
      {runsState.state === 'error' ? (
        <p className="pw-note" role="alert">
          {runsState.message}
        </p>
      ) : null}
      {runsState.state === 'ready' && runs.length === 0 ? (
        <p className="pw-note">No recorded runs are available to compare.</p>
      ) : null}

      {runs.length > 0 ? (
        <>
          <ul className="rc__choices">
            {runs.map((run) => (
              <li key={run.run_id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(run.run_id)}
                    disabled={
                      !selected.includes(run.run_id) && selected.length >= MAX_RUNS
                    }
                    onChange={() => toggle(run.run_id)}
                  />
                  <span>{runLabel(run)}</span>
                  <code>{run.run_id}</code>
                </label>
              </li>
            ))}
          </ul>
          <div className="action-row">
            <button
              type="button"
              className="pw-button pw-button--solid"
              disabled={selected.length < 2 || compareState.state === 'loading'}
              onClick={() => void compare()}
            >
              {compareState.state === 'loading' ? 'Comparing…' : 'Compare selected runs'}
            </button>
            <span className="pw-muted">{selected.length} selected</span>
          </div>
        </>
      ) : null}

      {compareState.state === 'error' ? (
        <p className="pw-note" role="alert">
          {compareState.message}
        </p>
      ) : null}

      {compareState.state === 'ready' ? (
        <>
          {compareState.comparison.comparable ? null : (
            <p className="pw-note" role="status">
              {compareState.comparison.reasons.join(' ')}
            </p>
          )}
          {compareState.comparison.runs.length === 0 ? (
            <p className="pw-note">No runs were returned for this comparison.</p>
          ) : (
            <div className="rc__scroll">
              <table className="mini-table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Status</th>
                    <th>Steps</th>
                    <th>Best reward</th>
                    <th>Δ best</th>
                    <th>Mean reward</th>
                    <th>Δ mean</th>
                    <th>Success</th>
                    <th>Δ success</th>
                  </tr>
                </thead>
                <tbody>
                  {compareState.comparison.runs.map((run) => {
                    const metrics = run.final_metrics
                    return (
                      <tr key={run.run_id}>
                        <td>
                          {runLabel(run)}
                          <br />
                          <span className="pw-mono">{run.run_id}</span>
                        </td>
                        <td>{run.status}</td>
                        <td>{format(run.total_timesteps, 0)}</td>
                        <td>{format(metrics.best_reward)}</td>
                        <td>{delta(metrics.best_reward, baseline?.best_reward)}</td>
                        <td>{format(metrics.mean_reward)}</td>
                        <td>{delta(metrics.mean_reward, baseline?.mean_reward)}</td>
                        <td>
                          {numeric(metrics.success_rate) === null
                            ? '—'
                            : `${((metrics.success_rate ?? 0) * 100).toFixed(1)}%`}
                        </td>
                        <td>{delta(metrics.success_rate, baseline?.success_rate)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {series.length > 0 ? (
            <LineChart
              title="Reward versus training steps by run"
              series={series}
              markers={[]}
              xLabel="Training steps"
              yLabel="Episode reward"
            />
          ) : (
            <p className="pw-note">No episode rewards were recorded for the selected runs.</p>
          )}
        </>
      ) : null}
    </div>
  )
}
