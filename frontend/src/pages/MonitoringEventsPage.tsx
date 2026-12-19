import { useMemo, useState } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { EventTimeline } from '../features/monitoring/EventTimeline'
import { LiveConnectionStatus } from '../features/monitoring/LiveConnectionStatus'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { NoRunSelected } from '../features/monitoring/NoRunSelected'
import { liveEventsToTimeline } from '../features/monitoring/eventPresentation'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { LiveEventsProvider, useLiveEventsContext } from '../contexts/LiveEventsContext'
import { formatUtcDate, formatUtcTime } from '../utils/datetime'

interface Props {
  runId: string | null
}

function EventsContent({ runId }: Props) {
  const live = useLiveEventsContext()
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')

  const events = liveEventsToTimeline(live.events)
  const types = useMemo(() => Array.from(new Set(events.map((e) => e.title))).sort(), [events])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter((e) => {
      if (typeFilter !== 'all' && e.title !== typeFilter) return false
      if (q === '') return true
      const hay = [e.title, e.detail ?? '', e.id, e.timestamp ?? ''].join(' ').toLowerCase()
      return hay.includes(q)
    })
  }, [events, query, typeFilter])

  const lastBatch =
    live.lastUpdated === null
      ? null
      : [formatUtcDate(live.lastUpdated), formatUtcTime(live.lastUpdated)]
          .filter((part): part is string => part !== null)
          .join(' ')

  return (
    <>
      <LiveConnectionStatus state={live.connection} />
      {live.connection === 'disconnected' ? (
        <div className="mon-reconnect">
          <p role="status">
            {live.transportError ??
              'The live connection stopped after its bounded retry budget. Training status is unchanged; recorded values may be stale.'}
          </p>
          <button type="button" className="mon-button" onClick={live.retry}>
            Reconnect
          </button>
        </div>
      ) : null}

      <MonitoringPanel
        title="Event stream"
        icon="layers"
        description="Recorded execution events for the selected run. Expand a row for raw IDs and payload."
        footer={
          runId === null ? undefined : (
            <span>
              {`Showing ${filtered.length} of ${events.length} event${events.length === 1 ? '' : 's'}`}
              {lastBatch === null ? ' · no batch received yet' : ` · last batch ${lastBatch}`}
            </span>
          )
        }
      >
        {runId === null ? (
          <NoRunSelected />
        ) : (
          <>
            <div className="mon-filters">
              <label className="mon-filter">
                <span className="mon-filter__label">Search</span>
                <input
                  type="search"
                  className="text-input mon-filter__input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Event type, step, reward, ID…"
                  aria-label="Search events"
                />
              </label>
              <label className="mon-filter">
                <span className="mon-filter__label">Event type</span>
                <select
                  className="text-input mon-filter__input"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter by event type"
                >
                  <option value="all">All types</option>
                  {types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {events.length === 0 ? (
              <EmptyState
                title="No events recorded for this scope"
                description="The backend replays its most recent events when the live connection opens. Nothing has been recorded for this run yet."
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                title="No matching events"
                description="Adjust the search or event type filter."
              />
            ) : (
              <EventTimeline events={filtered} detailed />
            )}
          </>
        )}
      </MonitoringPanel>
    </>
  )
}

export function MonitoringEventsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()

  return (
    <LiveEventsProvider runId={runId}>
      <MonitoringLayout
        selected={selected}
        runId={runId}
        incidentId={incidentId}
        onScope={onScope}
        onClearScope={onClearScope}
      >
        <EventsContent runId={runId} />
      </MonitoringLayout>
    </LiveEventsProvider>
  )
}
