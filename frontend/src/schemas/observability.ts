/**
 * Runtime shapes for the persistent monitoring APIs.
 *
 * The backend is authoritative: a response that does not match these shapes is
 * rejected rather than coerced into plausible-looking metrics. Unknown fields
 * are kept as `unknown` for display only.
 */

export type ObservabilitySeverity = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL'

export interface ObservabilityPage<T> {
  total: number
  limit: number
  offset: number
  items: T[]
}

export interface LogRecord {
  log_id: string
  project_id: string | null
  run_id: string
  experiment_id: string | null
  timestamp: string
  severity: ObservabilitySeverity
  component: string
  event_type: string
  message: string
  details: Record<string, unknown>
  stack_trace: string | null
  correlation_id: string
}

export interface AlertRule {
  rule_id: string
  project_id: string | null
  name: string
  metric: string
  comparator: 'below' | 'above' | 'drop_fraction' | 'flat_range'
  threshold: number
  severity: ObservabilitySeverity
  window: number
  cooldown_seconds: number
  enabled: boolean
  description: string
  default: boolean
}

export interface AlertRecord {
  alert_id: string
  run_id: string
  rule_id: string
  metric: string
  severity: ObservabilitySeverity
  value: number
  threshold: number
  message: string
  evidence: Record<string, unknown>
  timestamp: string
  correlation_id: string
  occurrences: number
}

export interface ResourceSample {
  sample_id: string
  run_id: string
  timestamp: string
  cpu: { percent: number; unit: string; basis: string }
  memory: {
    percent: number
    unit: string
    used_bytes: number
    total_bytes: number
    basis: string
  }
  gpu: {
    available: boolean
    count: number
    utilization_percent: number | null
    memory_percent: number | null
    unit: string
  }
  source: string
  metadata: Record<string, unknown>
}

export interface HealthCheck {
  name: string
  status: string
  detail: string
}

export interface HealthSnapshot {
  run_id: string
  status: string
  score: number | null
  as_of: string
  checks: HealthCheck[]
  alerts: Array<{ metric: string; severity: string; count: number }>
}

export interface DiagnosticReport {
  report_id: string
  run_id: string
  timestamp: string
  severity: ObservabilitySeverity
  status: string
  summary: string
  evidence: Array<Record<string, unknown>>
  causes: string[]
  impact: string
  correlation_id: string
  metadata: Record<string, unknown>
}

export interface ConfigurationDifference {
  path: string
  expected: unknown
  actual: unknown
}

export interface ConfigurationComparison {
  run_id: string
  available: boolean
  differences: ConfigurationDifference[]
  expected: Record<string, unknown>
  actual: Record<string, unknown>
  actual_environment_version: string | null
}

export interface TrendPoint {
  episode: number
  timestep: number | null
  reward: number
  moving_average: number
}

export interface TrendSnapshot {
  run_id: string
  available: boolean
  assessment: string
  change_fraction: number | null
  volatility: number | null
  episodes: number
  series: TrendPoint[]
  lengths: number[]
  thresholds: { flat_range: number; decline_fraction: number }
}

export interface DecisionRecord {
  step_index: number
  episode: number
  episode_step: number
  timestamp: string
  observation: unknown
  action: unknown
  reward: number
  next_observation: unknown
  terminated: boolean
  truncated: boolean
  source: string
  chaos: unknown
}

export interface ActiveRunSummary {
  session_id: string | null
  run_id: string | null
  status: string | null
  name: string | null
  agent: unknown
  environment: unknown
  health: HealthSnapshot | null
}

export interface MonitoringOverview {
  scope: string | null
  active_runs: ActiveRunSummary[]
  health: HealthSnapshot | null
  recent_alerts: AlertRecord[]
  recent_logs: LogRecord[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function requiredText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function boolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function array(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null
}

function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function severity(value: unknown): ObservabilitySeverity | null {
  if (
    value === 'DEBUG' ||
    value === 'INFO' ||
    value === 'WARNING' ||
    value === 'ERROR' ||
    value === 'CRITICAL'
  ) {
    return value
  }
  return null
}

function comparator(value: unknown): AlertRule['comparator'] | null {
  if (
    value === 'below' ||
    value === 'above' ||
    value === 'drop_fraction' ||
    value === 'flat_range'
  ) {
    return value
  }
  return null
}

export function parseLog(value: unknown): LogRecord | null {
  const r = record(value)
  if (!r) return null
  const level = severity(r.severity)
  const details = record(r.details)
  const logId = requiredText(r.log_id)
  const runId = requiredText(r.run_id)
  const timestamp = requiredText(r.timestamp)
  if (!level || !details || !logId || !runId || !timestamp) return null
  return {
    log_id: logId,
    project_id: text(r.project_id),
    run_id: runId,
    experiment_id: text(r.experiment_id),
    timestamp,
    severity: level,
    component: text(r.component) ?? 'UNKNOWN',
    event_type: text(r.event_type) ?? 'log',
    message: text(r.message) ?? '',
    details,
    stack_trace: text(r.stack_trace),
    correlation_id: text(r.correlation_id) ?? `run:${runId}`,
  }
}

export function parseRule(value: unknown): AlertRule | null {
  const r = record(value)
  if (!r) return null
  const level = severity(r.severity)
  const mode = comparator(r.comparator)
  const ruleId = requiredText(r.rule_id)
  const name = requiredText(r.name)
  const metric = requiredText(r.metric)
  const threshold = number(r.threshold)
  const window = number(r.window)
  const cooldown = number(r.cooldown_seconds)
  const enabled = boolean(r.enabled)
  if (
    !level ||
    !mode ||
    !ruleId ||
    !name ||
    !metric ||
    threshold === null ||
    window === null ||
    cooldown === null ||
    enabled === null
  ) {
    return null
  }
  return {
    rule_id: ruleId,
    project_id: text(r.project_id),
    name,
    metric,
    comparator: mode,
    threshold,
    severity: level,
    window,
    cooldown_seconds: cooldown,
    enabled,
    description: text(r.description) ?? '',
    default: boolean(r.default) ?? false,
  }
}

export function parseAlert(value: unknown): AlertRecord | null {
  const r = record(value)
  if (!r) return null
  const level = severity(r.severity)
  const alertId = requiredText(r.alert_id)
  const runId = requiredText(r.run_id)
  const timestamp = requiredText(r.timestamp)
  const valueNumber = number(r.value)
  const threshold = number(r.threshold)
  const occurrences = number(r.occurrences)
  if (
    !level ||
    !alertId ||
    !runId ||
    !timestamp ||
    valueNumber === null ||
    threshold === null ||
    occurrences === null
  ) {
    return null
  }
  return {
    alert_id: alertId,
    run_id: runId,
    rule_id: text(r.rule_id) ?? '',
    metric: text(r.metric) ?? '',
    severity: level,
    value: valueNumber,
    threshold,
    message: text(r.message) ?? '',
    evidence: record(r.evidence) ?? {},
    timestamp,
    correlation_id: text(r.correlation_id) ?? `run:${runId}`,
    occurrences,
  }
}

export function parseResource(value: unknown): ResourceSample | null {
  const r = record(value)
  const cpu = record(r?.cpu)
  const memory = record(r?.memory)
  const gpu = record(r?.gpu)
  if (!r || !cpu || !memory || !gpu) return null
  const sampleId = requiredText(r.sample_id)
  const runId = requiredText(r.run_id)
  const timestamp = requiredText(r.timestamp)
  const cpuPercent = number(cpu.percent)
  const memoryPercent = number(memory.percent)
  const used = number(memory.used_bytes)
  const total = number(memory.total_bytes)
  const available = boolean(gpu.available)
  const count = number(gpu.count)
  if (
    !sampleId ||
    !runId ||
    !timestamp ||
    cpuPercent === null ||
    memoryPercent === null ||
    used === null ||
    total === null ||
    available === null ||
    count === null
  ) {
    return null
  }
  const utilization = number(gpu.utilization_percent)
  const gpuMemory = number(gpu.memory_percent)
  return {
    sample_id: sampleId,
    run_id: runId,
    timestamp,
    cpu: {
      percent: cpuPercent,
      unit: text(cpu.unit) ?? 'percent',
      basis: text(cpu.basis) ?? '',
    },
    memory: {
      percent: memoryPercent,
      unit: text(memory.unit) ?? 'percent',
      used_bytes: used,
      total_bytes: total,
      basis: text(memory.basis) ?? '',
    },
    gpu: {
      available,
      count,
      utilization_percent: available ? utilization : null,
      memory_percent: available ? gpuMemory : null,
      unit: text(gpu.unit) ?? 'percent',
    },
    source: text(r.source) ?? 'unknown',
    metadata: record(r.metadata) ?? {},
  }
}

export function parseHealthCheck(value: unknown): HealthCheck | null {
  const r = record(value)
  if (!r) return null
  const name = requiredText(r.name)
  const status = requiredText(r.status)
  if (!name || !status) return null
  return { name, status, detail: text(r.detail) ?? '' }
}

export function parseHealth(value: unknown): HealthSnapshot | null {
  const r = record(value)
  if (!r) return null
  const runId = requiredText(r.run_id)
  const status = requiredText(r.status)
  const asOf = requiredText(r.as_of)
  const checks = array(r.checks)
  if (!runId || !status || !asOf || !checks) return null
  const parsedChecks = checks.map(parseHealthCheck)
  if (parsedChecks.some((check) => check === null)) return null
  const alertRows = array(r.alerts) ?? []
  const alerts: HealthSnapshot['alerts'] = []
  for (const row of alertRows) {
    const item = record(row)
    const metric = text(item?.metric)
    const level = text(item?.severity)
    const count = number(item?.count)
    if (!metric || !level || count === null) return null
    alerts.push({ metric, severity: level, count })
  }
  return {
    run_id: runId,
    status,
    score: number(r.score),
    as_of: asOf,
    checks: parsedChecks as HealthCheck[],
    alerts,
  }
}

export function parseDiagnostic(value: unknown): DiagnosticReport | null {
  const r = record(value)
  if (!r) return null
  const level = severity(r.severity)
  const reportId = requiredText(r.report_id)
  const runId = requiredText(r.run_id)
  const timestamp = requiredText(r.timestamp)
  const summary = text(r.summary)
  const impact = text(r.impact)
  const evidence = array(r.evidence)
  const causes = array(r.causes)
  if (
    !level ||
    !reportId ||
    !runId ||
    !timestamp ||
    summary === null ||
    impact === null ||
    !evidence ||
    !causes
  ) {
    return null
  }
  const parsedEvidence = evidence.map(record)
  const parsedCauses = causes.map(text)
  if (parsedEvidence.some((item) => item === null) || parsedCauses.some((item) => item === null)) {
    return null
  }
  return {
    report_id: reportId,
    run_id: runId,
    timestamp,
    severity: level,
    status: text(r.status) ?? 'unknown',
    summary,
    evidence: parsedEvidence as Array<Record<string, unknown>>,
    causes: parsedCauses as string[],
    impact,
    correlation_id: text(r.correlation_id) ?? `run:${runId}`,
    metadata: record(r.metadata) ?? {},
  }
}

export function parseConfiguration(value: unknown): ConfigurationComparison | null {
  const r = record(value)
  if (!r) return null
  const runId = requiredText(r.run_id)
  const available = boolean(r.available)
  const differences = array(r.differences)
  const expected = record(r.expected)
  const actual = record(r.actual)
  if (!runId || available === null || !differences || !expected || !actual) return null
  const parsed = differences.map((item) => {
    const row = record(item)
    const path = text(row?.path)
    return path === null ? null : { path, expected: row?.expected, actual: row?.actual }
  })
  if (parsed.some((item) => item === null)) return null
  return {
    run_id: runId,
    available,
    differences: parsed as ConfigurationDifference[],
    expected,
    actual,
    actual_environment_version: text(r.actual_environment_version),
  }
}

export function parseTrend(value: unknown): TrendSnapshot | null {
  const r = record(value)
  const thresholds = record(r?.thresholds)
  if (!r || !thresholds) return null
  const runId = requiredText(r.run_id)
  const available = boolean(r.available)
  const assessment = requiredText(r.assessment)
  const episodes = number(r.episodes)
  const series = array(r.series)
  const lengths = array(r.lengths)
  const flat = number(thresholds.flat_range)
  const decline = number(thresholds.decline_fraction)
  if (
    !runId ||
    available === null ||
    !assessment ||
    episodes === null ||
    !series ||
    !lengths ||
    flat === null ||
    decline === null
  ) {
    return null
  }
  const points: TrendPoint[] = []
  for (const item of series) {
    const row = record(item)
    const episode = number(row?.episode)
    const reward = number(row?.reward)
    const movingAverage = number(row?.moving_average)
    if (episode === null || reward === null || movingAverage === null) return null
    points.push({
      episode,
      timestep: number(row?.timestep),
      reward,
      moving_average: movingAverage,
    })
  }
  const parsedLengths = lengths.map(number)
  if (parsedLengths.some((item) => item === null)) return null
  return {
    run_id: runId,
    available,
    assessment,
    change_fraction: number(r.change_fraction),
    volatility: number(r.volatility),
    episodes,
    series: points,
    lengths: parsedLengths as number[],
    thresholds: { flat_range: flat, decline_fraction: decline },
  }
}

export function parseDecision(value: unknown): DecisionRecord | null {
  const r = record(value)
  if (!r) return null
  const stepIndex = number(r.step_index)
  const episode = number(r.episode)
  const episodeStep = number(r.episode_step)
  const timestamp = requiredText(r.timestamp)
  const reward = number(r.reward)
  const terminated = boolean(r.terminated)
  const truncated = boolean(r.truncated)
  const source = text(r.source)
  if (
    stepIndex === null ||
    episode === null ||
    episodeStep === null ||
    !timestamp ||
    reward === null ||
    terminated === null ||
    truncated === null ||
    source === null
  ) {
    return null
  }
  return {
    step_index: stepIndex,
    episode,
    episode_step: episodeStep,
    timestamp,
    observation: r.observation,
    action: r.action,
    reward,
    next_observation: r.next_observation,
    terminated,
    truncated,
    source,
    chaos: r.chaos,
  }
}

export function parsePage<T>(
  value: unknown,
  parseItem: (item: unknown) => T | null,
): ObservabilityPage<T> | null {
  const r = record(value)
  if (!r) return null
  const total = number(r.total)
  const limit = number(r.limit)
  const offset = number(r.offset)
  const items = array(r.items)
  if (total === null || limit === null || offset === null || !items) return null
  const parsed = items.map(parseItem)
  if (parsed.some((item) => item === null)) return null
  return { total, limit, offset, items: parsed as T[] }
}

function parseActiveRun(value: unknown): ActiveRunSummary | null {
  const r = record(value)
  if (!r) return null
  const health = r.health === null || r.health === undefined ? null : parseHealth(r.health)
  if (r.health !== null && r.health !== undefined && health === null) return null
  return {
    session_id: text(r.session_id),
    run_id: text(r.run_id),
    status: text(r.status),
    name: text(r.name),
    agent: r.agent,
    environment: r.environment,
    health,
  }
}

export function parseOverview(value: unknown): MonitoringOverview | null {
  const r = record(value)
  if (!r) return null
  const active = array(r.active_runs)
  const alerts = array(r.recent_alerts)
  const logs = array(r.recent_logs)
  if (!active || !alerts || !logs) return null
  const parsedActive = active.map(parseActiveRun)
  const parsedAlerts = alerts.map(parseAlert)
  const parsedLogs = logs.map(parseLog)
  if (
    parsedActive.some((item) => item === null) ||
    parsedAlerts.some((item) => item === null) ||
    parsedLogs.some((item) => item === null)
  ) {
    return null
  }
  const health = r.health === null || r.health === undefined ? null : parseHealth(r.health)
  if (r.health !== null && r.health !== undefined && health === null) return null
  return {
    scope: text(r.scope),
    active_runs: parsedActive as ActiveRunSummary[],
    health,
    recent_alerts: parsedAlerts as AlertRecord[],
    recent_logs: parsedLogs as LogRecord[],
  }
}
