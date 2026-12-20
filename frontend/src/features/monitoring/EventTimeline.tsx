import { useState } from 'react'
import { formatUtcDate, formatUtcTime } from '../../utils/datetime'

/**
 * Event categories are a *presentation* mapping, not an API contract. The
 * mapping from backend event types is unconfirmed (TODO T-1004), so this
 * component accepts an explicit category and falls back to `unknown`.
 */
export type EventCategory =
  'observation' | 'verification' | 'diagnosis' | 'recovery' | 'evaluation' | 'unknown'

export interface TimelineEvent {
  id: string
  /**
   * ISO-8601 timestamp as recorded by the backend, or `null` when the record
   * carries no timestamp. A missing time renders as "Not recorded" instead of
   * a placeholder clock value.
   */
  timestamp: string | null
  category: EventCategory
  title: string
  detail?: string
  /** Source component or detector name, when recorded. */
  source?: string
  /** Raw payload for detailed inspection (JSON-serializable). */
  raw?: unknown
}

const categoryLabel: Record<EventCategory, string> = {
  observation: 'Observation',
  verification: 'Verification',
  diagnosis: 'Diagnosis',
  recovery: 'Recovery',
  evaluation: 'Evaluation',
  unknown: 'Unclassified',
}

/** Marker shapes differ per category so events are not distinguished by colour. */
function CategoryMarker({ category }: { category: EventCategory }) {
  const base = {
    width: '9px',
    height: '9px',
    border: '1px solid var(--text-primary)',
    background: 'transparent',
  } as const

  switch (category) {
    case 'observation':
      return <span aria-hidden="true" style={{ ...base, borderRadius: '50%' }} />
    case 'verification':
      return (
        <span
          aria-hidden="true"
          style={{ ...base, borderRadius: '50%', background: 'var(--text-primary)' }}
        />
      )
    case 'diagnosis':
      return <span aria-hidden="true" style={{ ...base, transform: 'rotate(45deg)' }} />
    case 'recovery':
      return <span aria-hidden="true" style={{ ...base, background: 'var(--text-primary)' }} />
    case 'evaluation':
      return (
        <span
          aria-hidden="true"
          style={{
            ...base,
            borderRadius: 'var(--radius-sm)',
            borderStyle: 'double',
            borderWidth: '3px',
          }}
        />
      )
    case 'unknown':
    default:
      return <span aria-hidden="true" style={{ ...base, borderStyle: 'dashed' }} />
  }
}

interface EventTimelineProps {
  events: TimelineEvent[]
  /** Total number of recorded events, when larger than `events` (bounded window). */
  totalCount?: number
  /** Compact preview: hide raw UUIDs and long metadata. */
  compact?: boolean
  /** Detailed view: show expandable raw payload/UUID rows. */
  detailed?: boolean
  /** Id of the event whose correlated metrics are currently highlighted. */
  selectedId?: string | null
  /** Called when a user selects an event to correlate with metrics. */
  onSelect?: (event: TimelineEvent) => void
}

function shortTime(timestamp: string | null): { time: string; date: string | null } {
  if (timestamp === null) return { time: 'Not recorded', date: null }
  return {
    time: formatUtcTime(timestamp) ?? 'Invalid time',
    date: formatUtcDate(timestamp),
  }
}

function DetailBlock({ event }: { event: TimelineEvent }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mon-event__details">
      <button
        type="button"
        className="mon-event__details-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? 'Hide details' : 'Details'}
      </button>
      {open ? (
        <div className="mon-event__raw">
          <div className="mon-event__raw-row">
            <span className="mon-event__raw-key">Event ID</span>
            <code className="mon-event__raw-value">{event.id}</code>
          </div>
          {event.raw === undefined ? null : (
            <pre className="mon-event__payload">{JSON.stringify(event.raw, null, 2)}</pre>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function EventTimeline({
  events,
  totalCount,
  compact = false,
  detailed = false,
  selectedId = null,
  onSelect,
}: EventTimelineProps) {
  const summary = (event: TimelineEvent) =>
    onSelect === undefined ? (
      (event.detail ?? '—')
    ) : (
      <button
        type="button"
        className="mon-event__correlate"
        aria-pressed={selectedId === event.id}
        title="Highlight metrics recorded near this event"
        onClick={() => onSelect(event)}
      >
        {event.detail ?? event.title}
      </button>
    )

  if (events.length === 0) {
    return null
  }

  if (compact) {
    return (
      <div className="mon-event-table-wrap">
        <table className="mon-event-table" aria-label="Recent execution events">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Type</th>
              <th scope="col">Summary</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => {
              const { time } = shortTime(event.timestamp)
              return (
                <tr key={event.id}>
                  <td className="mon-event-table__time">
                    {event.timestamp === null ? (
                      <span className="mon-muted">Not recorded</span>
                    ) : (
                      <time dateTime={event.timestamp}>{time}</time>
                    )}
                  </td>
                  <td className="mon-event-table__type">
                    <span className="mon-event-table__type-pill">{event.title}</span>
                  </td>
                  <td className="mon-event-table__summary">{summary(event)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {totalCount !== undefined && totalCount > events.length ? (
          <p className="mon-hint" style={{ marginTop: 'var(--space-3)' }}>
            Showing {events.length} of {totalCount} recorded events.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      <ol className="mon-timeline" aria-label="Recorded execution events, most recent first">
        {events.map((event, index) => {
          const { time, date } = shortTime(event.timestamp)

          return (
            <li
              key={event.id}
              className="mon-timeline__item"
              style={{ borderTop: index === 0 ? 'none' : undefined }}
            >
              <div className="mon-timeline__time">
                {event.timestamp === null ? (
                  <span className="mon-muted">Not recorded</span>
                ) : (
                  <time dateTime={event.timestamp} className="mon-timeline__clock">
                    {time}
                  </time>
                )}
                {date ? <span className="mon-timeline__date">{date}</span> : null}
              </div>

              <div className="mon-timeline__rail" aria-hidden="true">
                {index !== events.length - 1 ? <span className="mon-timeline__line" /> : null}
                <CategoryMarker category={event.category} />
              </div>

              <div className="mon-timeline__body">
                <div className="mon-timeline__meta">
                  <span className="mon-timeline__category">{categoryLabel[event.category]}</span>
                  {event.source ? (
                    <span className="mon-timeline__source">{event.source}</span>
                  ) : null}
                </div>
                <span className="mon-timeline__title">{event.title}</span>
                {onSelect ? (
                  <button
                    type="button"
                    className="mon-event__correlate"
                    aria-pressed={selectedId === event.id}
                    onClick={() => onSelect(event)}
                  >
                    Correlate metrics
                  </button>
                ) : null}
                {event.detail ? <span className="mon-timeline__detail">{event.detail}</span> : null}
                {detailed ? (
                  <DetailBlock event={event} />
                ) : (
                  <span className="mon-timeline__id">{event.id}</span>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {totalCount !== undefined && totalCount > events.length ? (
        <p className="mon-hint" style={{ marginTop: 'var(--space-3)' }}>
          Showing {events.length} of {totalCount} recorded events.
        </p>
      ) : null}
    </div>
  )
}
