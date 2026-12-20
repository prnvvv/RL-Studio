import { useState, type FormEvent } from 'react'
import { DataTable, type DataTableColumn } from '../../components/ui/DataTable'
import type { AlertRule, ObservabilitySeverity } from '../../schemas/observability'
import type { AlertRuleInput, ObservabilityService } from '../../services/observability'
import { ObservabilityQueryState } from './ObservabilityQueryState'
import { MonitoringPanel } from './MonitoringPanel'
import { formatNumber, severityLabel } from './observabilityPresentation'
import { useAlertRules } from './useObservabilityQueries'

const SEVERITIES: ObservabilitySeverity[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']
const COMPARATORS: AlertRule['comparator'][] = ['below', 'above', 'drop_fraction', 'flat_range']

function blankRule(): AlertRuleInput {
  return {
    name: '',
    metric: '',
    comparator: 'below',
    threshold: 0,
    severity: 'WARNING',
    window: 5,
    cooldown_seconds: 300,
    enabled: true,
    description: '',
  }
}

interface Notice {
  tone: 'ok' | 'error'
  text: string
}

function noticeFrom(
  result: { state: 'error'; error: { message: string; detail?: string } } | { state: 'ok' },
  okText: string,
): Notice {
  if (result.state === 'ok') return { tone: 'ok', text: okText }
  const parts = [result.error.message, result.error.detail].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  )
  return { tone: 'error', text: parts.join(' ') }
}

interface AlertsConfigPanelProps {
  service: ObservabilityService
}

export function AlertsConfigPanel({ service }: AlertsConfigPanelProps) {
  const rules = useAlertRules()
  const [form, setForm] = useState<AlertRuleInput>(blankRule)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)

  function update<K extends keyof AlertRuleInput>(key: K, value: AlertRuleInput[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setNotice(null)
    const result = await service.saveRule(form)
    setNotice(
      noticeFrom(
        result,
        result.state === 'ok'
          ? `${result.data.name} ${form.rule_id === undefined ? 'created' : 'updated'}.`
          : '',
      ),
    )
    if (result.state === 'ok') {
      setForm(blankRule())
      rules.reload()
    }
    setBusy(false)
  }

  async function toggle(rule: AlertRule) {
    setBusy(true)
    setNotice(null)
    const result = await service.setRuleEnabled(rule.rule_id, !rule.enabled)
    setNotice(
      noticeFrom(
        result,
        result.state === 'ok'
          ? `${result.data.name} ${result.data.enabled ? 'enabled' : 'disabled'}.`
          : '',
      ),
    )
    if (result.state === 'ok') rules.reload()
    setBusy(false)
  }

  async function remove(rule: AlertRule) {
    setBusy(true)
    setNotice(null)
    const result = await service.deleteRule(rule.rule_id)
    setNotice(noticeFrom(result, result.state === 'ok' ? `${rule.name} deleted.` : ''))
    if (result.state === 'ok') {
      if (form.rule_id === rule.rule_id) setForm(blankRule())
      rules.reload()
    }
    setBusy(false)
  }

  const columns: DataTableColumn<AlertRule>[] = [
    {
      id: 'name',
      header: 'Rule',
      render: (row) => (
        <div className="obs-rule-name">
          <span>{row.name}</span>
          <span className="obs-muted">{row.default ? 'default' : 'project rule'}</span>
        </div>
      ),
    },
    {
      id: 'metric',
      header: 'Condition',
      mono: true,
      render: (row) => `${row.metric} ${row.comparator} ${formatNumber(row.threshold, 4)}`,
    },
    {
      id: 'severity',
      header: 'Severity',
      render: (row) => <Severity value={row.severity} />,
    },
    {
      id: 'window',
      header: 'Window / cooldown',
      align: 'right',
      render: (row) => `${row.window} samples / ${row.cooldown_seconds}s`,
    },
    {
      id: 'enabled',
      header: 'State',
      render: (row) => <span className="obs-muted">{row.enabled ? 'enabled' : 'disabled'}</span>,
    },
    {
      id: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="obs-row-actions">
          <button
            type="button"
            className="mon-button mon-button--small"
            disabled={busy}
            onClick={() => {
              setForm({
                rule_id: row.rule_id,
                name: row.name,
                metric: row.metric,
                comparator: row.comparator,
                threshold: row.threshold,
                severity: row.severity,
                window: row.window,
                cooldown_seconds: row.cooldown_seconds,
                enabled: row.enabled,
                description: row.description,
              })
              setNotice(null)
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="mon-button mon-button--small"
            disabled={busy}
            onClick={() => void toggle(row)}
          >
            {row.enabled ? 'Disable' : 'Enable'}
          </button>
          <button
            type="button"
            className="mon-button mon-button--small"
            disabled={busy}
            onClick={() => void remove(row)}
          >
            Delete
          </button>
        </div>
      ),
    },
  ]

  return (
    <>
      <MonitoringPanel
        title="Alert rules"
        icon="target"
        description="Project-scoped thresholds. Changes apply to the active project only."
        actions={
          <button
            type="button"
            className="mon-button mon-button--small"
            onClick={() => {
              setForm(blankRule())
              setNotice(null)
            }}
          >
            New rule
          </button>
        }
      >
        {notice === null ? null : (
          <p
            className={`obs-notice obs-notice--${notice.tone}`}
            role={notice.tone === 'error' ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
        )}
        <ObservabilityQueryState
          query={rules}
          isEmpty={(list) => list.items.length === 0}
          emptyTitle="No alert rules configured"
          emptyDescription="Create a rule below to evaluate recorded training metrics against a threshold."
          staleSubject="Alert rules"
        >
          {(list) => (
            <DataTable
              caption="Alert rules"
              columns={columns}
              rows={list.items}
              getRowId={(row) => row.rule_id}
              empty="No alert rules were returned."
            />
          )}
        </ObservabilityQueryState>
      </MonitoringPanel>

      <MonitoringPanel
        title={form.rule_id === undefined ? 'Create rule' : 'Edit rule'}
        icon="compare"
        description="Thresholds and severity are stored and evaluated by the backend."
      >
        <form className="obs-form" onSubmit={(event) => void save(event)}>
          <label className="mon-filter">
            <span className="mon-filter__label">Name</span>
            <input
              className="mon-filter__input"
              value={form.name}
              maxLength={80}
              required
              onChange={(event) => update('name', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Metric</span>
            <input
              className="mon-filter__input"
              value={form.metric}
              maxLength={48}
              required
              placeholder="reward_drop_fraction"
              onChange={(event) => update('metric', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Comparator</span>
            <select
              className="mon-filter__input"
              value={form.comparator}
              onChange={(event) =>
                update('comparator', event.currentTarget.value as AlertRule['comparator'])
              }
            >
              {COMPARATORS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Threshold</span>
            <input
              className="mon-filter__input"
              type="number"
              step="any"
              required
              value={form.threshold}
              onChange={(event) => update('threshold', Number(event.currentTarget.value))}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Severity</span>
            <select
              className="mon-filter__input"
              value={form.severity}
              onChange={(event) =>
                update('severity', event.currentTarget.value as ObservabilitySeverity)
              }
            >
              {SEVERITIES.map((value) => (
                <option key={value} value={value}>
                  {severityLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Window (samples)</span>
            <input
              className="mon-filter__input"
              type="number"
              min={2}
              max={50}
              required
              value={form.window}
              onChange={(event) => update('window', Number(event.currentTarget.value))}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Cooldown (seconds)</span>
            <input
              className="mon-filter__input"
              type="number"
              min={1}
              max={86400}
              required
              value={form.cooldown_seconds}
              onChange={(event) => update('cooldown_seconds', Number(event.currentTarget.value))}
            />
          </label>
          <label className="mon-filter obs-form__wide">
            <span className="mon-filter__label">Description</span>
            <input
              className="mon-filter__input"
              value={form.description}
              maxLength={500}
              onChange={(event) => update('description', event.currentTarget.value)}
            />
          </label>
          <label className="mon-toggle obs-form__wide">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => update('enabled', event.currentTarget.checked)}
            />
            Evaluate this rule
          </label>
          <div className="obs-form__actions">
            <button type="submit" className="mon-button" disabled={busy}>
              {form.rule_id === undefined ? 'Create rule' : 'Save changes'}
            </button>
            {form.rule_id === undefined ? null : (
              <button
                type="button"
                className="mon-button mon-button--small"
                disabled={busy}
                onClick={() => setForm(blankRule())}
              >
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </MonitoringPanel>
    </>
  )
}

function Severity({ value }: { value: string }) {
  return (
    <span className={`obs-severity obs-severity--${value.toLowerCase()}`}>
      {severityLabel(value)}
    </span>
  )
}
