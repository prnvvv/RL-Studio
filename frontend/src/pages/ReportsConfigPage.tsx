import { EmptyState } from '../components/ui/EmptyState'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { formatUtcDate } from '../utils/datetime'
import '../features/monitoring/monitoring.css'
import '../features/reports/reports.css'

const NA = 'Not recorded'

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return NA
  if (typeof value === 'boolean') return value ? 'Enabled' : 'Disabled'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.length === 0 ? 'None' : value.map(formatValue).join(', ')
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    return entries.length === 0
      ? NA
      : entries.map(([k, v]) => `${k}: ${formatValue(v)}`).join(' · ')
  }
  return String(value)
}

function entries(record: Record<string, unknown> | undefined): Array<[string, string]> {
  if (!record) return []
  return Object.entries(record)
    .filter(([k]) => k !== 'config' && k !== 'spec')
    .slice(0, 8)
    .map(([k, v]) => [k.replace(/_/g, ' '), formatValue(v)])
}

function ConfigBlock({ title, items }: { title: string; items: Array<[string, string]> }) {
  return (
    <div className="rp-config-block">
      <h3 className="rp-config-block__title">{title}</h3>
      {items.length === 0 ? (
        <p className="sh-muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
          {NA}
        </p>
      ) : (
        <dl className="rp-config-dl">
          {items.map(([label, value]) => (
            <div key={label} className="rp-config-row">
              <dt className="rp-config-row__label">{label}</dt>
              <dd className="rp-config-row__value">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function ReportsConfigPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  const { run, detail } = selected
  const agentSnap = detail?.snapshots.agent
  const envSnap = detail?.snapshots.environment
  const trainingSnap = detail?.snapshots.training

  const agentItems: Array<[string, string]> = [
    ['Agent', run?.agent_name ?? NA],
    ['Agent version', run?.agent_version == null ? NA : String(run.agent_version)],
    ['Algorithm', run?.algorithm ?? NA],
    ...entries(agentSnap),
  ]

  const envItems: Array<[string, string]> = [
    ['Environment', run?.environment_name ?? NA],
    ['Config name', run?.environment_config_name ?? NA],
    [
      'Config version',
      run?.environment_config_version == null ? NA : String(run.environment_config_version),
    ],
    ...entries(envSnap),
  ]

  const trainingItems: Array<[string, string]> = [
    ['Seed', run?.seed == null ? NA : String(run.seed)],
    ['Total timesteps', run?.total_timesteps == null ? NA : String(run.total_timesteps)],
    ['Total episodes', run?.total_episodes == null ? NA : String(run.total_episodes)],
    ['Started', run?.started_at ? (formatUtcDate(run.started_at) ?? NA) : NA],
    ['Finished', run?.finished_at ? (formatUtcDate(run.finished_at) ?? NA) : NA],
    ...entries(trainingSnap),
  ]

  return (
    <ReportsLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
      hasRuns={selected.runs.length > 0}
    >
      {run === null ? (
        <EmptyState
          title="No run selected"
          description="Choose a run from the header or open the History tab."
        />
      ) : (
        <MonitoringPanel
          title="Configuration"
          icon="layers"
          description="Recorded parameters for the selected run."
        >
          <div className="rp-config-grid">
            <ConfigBlock title="Agent parameters" items={agentItems} />
            <ConfigBlock title="Environment parameters" items={envItems} />
            <ConfigBlock title="Training settings" items={trainingItems} />
          </div>
        </MonitoringPanel>
      )}
    </ReportsLayout>
  )
}
