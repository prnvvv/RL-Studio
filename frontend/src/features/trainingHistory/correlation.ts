import type { EpisodeRecord } from '../../services/trainingHistory'

export function pearson(xs: number[], ys: number[]): number | null {
  const pairs = xs
    .map((x, index) => ({ x, y: ys[index] }))
    .filter((pair) => Number.isFinite(pair.x) && Number.isFinite(pair.y))
  if (pairs.length < 3) return null
  const meanX = pairs.reduce((sum, pair) => sum + pair.x, 0) / pairs.length
  const meanY = pairs.reduce((sum, pair) => sum + pair.y, 0) / pairs.length
  let covariance = 0
  let varianceX = 0
  let varianceY = 0
  for (const pair of pairs) {
    const dx = pair.x - meanX
    const dy = pair.y - meanY
    covariance += dx * dy
    varianceX += dx * dx
    varianceY += dy * dy
  }
  if (varianceX === 0 || varianceY === 0) return null
  return covariance / Math.sqrt(varianceX * varianceY)
}

export interface CorrelationRow {
  label: string
  coefficient: number | null
  points: Array<{ x: number; y: number }>
  xLabel: string
  yLabel: string
}

function values(episodes: EpisodeRecord[], key: string): number[] {
  return episodes.map((episode, index) => {
    const value = episode[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : index + 1
  })
}

export function analyzeCorrelations(episodes: EpisodeRecord[]): CorrelationRow[] {
  if (episodes.length === 0) return []
  const reward = values(episodes, 'reward')
  const length = values(episodes, 'length')
  const step = values(episodes, 'end_step')
  return [
    {
      label: 'Reward vs episode length',
      coefficient: pearson(length, reward),
      points: length.map((x, index) => ({ x, y: reward[index] })),
      xLabel: 'Episode length',
      yLabel: 'Reward',
    },
    {
      label: 'Reward vs training step',
      coefficient: pearson(step, reward),
      points: step.map((x, index) => ({ x, y: reward[index] })),
      xLabel: 'Training step',
      yLabel: 'Reward',
    },
  ]
}

export function movingAverage(values: number[], window: number): number[] {
  if (window <= 0) return []
  return values.map((_, index) => {
    const start = Math.max(0, index - window + 1)
    const slice = values.slice(start, index + 1)
    return slice.reduce((sum, value) => sum + value, 0) / slice.length
  })
}
