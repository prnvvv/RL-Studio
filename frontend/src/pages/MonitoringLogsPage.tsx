import { useEffect, useState, type FormEvent } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { LogDetailBody, LogTable } from '../features/monitoring/ObservabilityTables'
import { ObservabilityPager } from '../features/monitoring/ObservabilityPager'
import { ObservabilityQueryState } from '../features/monitoring/ObservabilityQueryState'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import {
  useObservabilityLogs,
  useObservabilityService,
} from '../features/monitoring/useObservabilityQueries'
import { useServiceQuery } from '../hooks/useServiceQuery'
import type { ObservabilitySeverity } from '../schemas/observability'
import type { LogQuery } from '../services/observability'

const SEVERITIES: ObservabilitySeverity[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']
const PAGE_SIZE = 100

interface LogFilters {
  severity: ObservabilitySeverity | ''
  runId: string
  experimentId: string
  component: string
  eventType: string
  q: string
  from: string
  to: string
}

function emptyFilters(): LogFilters {
  return {
    severity: '',
    runId: '',
    experimentId: '',
    component: '',
    eventType: '',
    q: '',
    from: '',
    to: '',
  }
}

function toIso(localValue: string): string | undefined {
  if (localValue.trim() === '') return undefined
  const parsed = new Date(localValue)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

function committedQuery(filters: LogFilters, offset: number): LogQuery {
  return {
    severity: filters.severity === '' ? undefined : filters.severity,
    runId: filters.runId.trim() === '' ? undefined : filters.runId.trim(),
    experimentId: filters.experimentId.trim() === '' ? undefined : filters.experimentId.trim(),
    component: filters.component.trim() === '' ? undefined : filters.component.trim(),
    eventType: filters.eventType.trim() === '' ? undefined : filters.eventType.trim(),
    q: filters.q.trim() === '' ? undefined : filters.q.trim(),
    from: toIso(filters.from),
    to: toIso(filters.to),
    limit: PAGE_SIZE,
    offset,
  }
}

function LogDetail({ logId }: { logId: string }) {
  const service = useObservabilityService()
  const query = useServiceQuery((signal) => service.log(logId, signal), [service, logId])
  return (
    <ObservabilityQueryState
      query={query}
      isEmpty={() => false}
      emptyTitle="Log not found"
      emptyDescription="The selected log could not be read."
      staleSubject="Log detail"
    >
      {(detail) => <LogDetailBody row={detail} />}
    </ObservabilityQueryState>
  )
}

function LogsContent({ scopeRunId }: { scopeRunId: string | null }) {
  const [draft, setDraft] = useState<LogFilters>(emptyFilters)
  const [queryFilters, setQueryFilters] = useState<LogFilters>(emptyFilters)
  const [offset, setOffset] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const query = useObservabilityLogs(committedQuery(queryFilters, offset))

  useEffect(() => {
    const scoped = scopeRunId === null ? '' : scopeRunId
    setDraft((current) => ({ ...current, runId: scoped }))
    setQueryFilters((current) => ({ ...current, runId: scoped }))
    setOffset(0)
    setSelectedId(null)
  }, [scopeRunId])

  function update<K extends keyof LogFilters>(key: K, value: LogFilters[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setQueryFilters(draft)
    setOffset(0)
    setSelectedId(null)
  }

  return (
    <>
      <MonitoringPanel
        title="Log filters"
        icon="info"
        description="Filters are sent to the backend. An empty result means nothing matched this scope."
      >
        <form className="mon-filters obs-form" onSubmit={submit}>
          <label className="mon-filter">
            <span className="mon-filter__label">Severity</span>
            <select
              className="mon-filter__input"
              value={draft.severity}
              onChange={(event) =>
                update('severity', event.currentTarget.value as ObservabilitySeverity | '')
              }
            >
              <option value="">All severities</option>
              {SEVERITIES.map((value) => (
                <option key={value} value={value}>
                  {value.toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Run id</span>
            <input
              className="mon-filter__input"
              value={draft.runId}
              onChange={(event) => update('runId', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Component</span>
            <input
              className="mon-filter__input"
              value={draft.component}
              placeholder="TRAINING"
              onChange={(event) => update('component', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Experiment id</span>
            <input
              className="mon-filter__input"
              value={draft.experimentId}
              onChange={(event) => update('experimentId', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Event type</span>
            <input
              className="mon-filter__input"
              value={draft.eventType}
              onChange={(event) => update('eventType', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">Search message</span>
            <input
              className="mon-filter__input"
              value={draft.q}
              maxLength={120}
              onChange={(event) => update('q', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">From (local time)</span>
            <input
              className="mon-filter__input"
              type="datetime-local"
              value={draft.from}
              onChange={(event) => update('from', event.currentTarget.value)}
            />
          </label>
          <label className="mon-filter">
            <span className="mon-filter__label">To (local time)</span>
            <input
              className="mon-filter__input"
              type="datetime-local"
              value={draft.to}
              onChange={(event) => update('to', event.currentTarget.value)}
            />
          </label>
          <div className="obs-form__actions obs-form__wide">
            <button type="submit" className="mon-button">
              Apply filters
            </button>
          </div>
        </form>
      </MonitoringPanel>

      <div className="obs-two-column">
        <MonitoringPanel title="Log explorer" icon="layers">
          <ObservabilityQueryState
            query={query}
            isEmpty={(page) => page.items.length === 0}
            emptyTitle="No log entries recorded"
            emptyDescription="The project has no persisted log entries matching this filter."
            loadingRows={6}
            staleSubject="Log explorer"
          >
            {(page) => (
              <>
                <LogTable
                  rows={page.items}
                  selectedId={selectedId}
                  onSelect={(id) => setSelectedId((current) => (current === id ? null : id))}
                />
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
          title="Log detail"
          icon="info"
          description="Structured metadata is redacted by the backend before it is stored."
        >
          {selectedId === null ? (
            <EmptyState
              title="No log selected"
              description="Choose a log entry to inspect its recorded metadata and correlation id."
            />
          ) : (
            <LogDetail logId={selectedId} />
          )}
        </MonitoringPanel>
      </div>
    </>
  )
}

export function MonitoringLogsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  return (
    <MonitoringLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
    >
      <LogsContent scopeRunId={runId} />
    </MonitoringLayout>
  )
}
