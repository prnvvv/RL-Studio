/**
 * Live event presentation — derived, deterministic.
 *
 * Maps the provisional event wire shape (`schemas/events.ts`) onto the
 * timeline's display model. Rules enforced:
 *
 * - The title is the recorded `event_type` verbatim. The mapping from backend
 *   event types onto the documented observation/verification/diagnosis/
 *   recovery/evaluation categories is not agreed (TODO T-1004), so every event
 *   is presented as unclassified rather than guessed into a category.
 * - Detail text is composed only from fields the stream recorded. A missing
 *   field is omitted from the sentence instead of being shown as a zero.
 * - No source component is claimed: the stream does not send one.
 */
import type { LiveEventPayload } from '../../schemas/events'
import type { TimelineEvent } from './EventTimeline'

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}` : value
}

/** Compact summary for the overview preview (no raw UUIDs). */
function summaryParts(event: LiveEventPayload): string[] {
  const parts: string[] = []
  if (event.timestep !== null) parts.push(`Step ${event.timestep.toLocaleString()}`)
  if (event.actual_reward !== null) parts.push(`Reward ${String(event.actual_reward)}`)
  if (event.episode_id !== null) parts.push(`Episode ${shortId(event.episode_id)}`)
  return parts
}

export function liveEventToTimelineEvent(event: LiveEventPayload): TimelineEvent {
  const detail = summaryParts(event).join(' · ')

  return {
    id: event.event_id,
    timestamp: event.timestamp,
    category: 'unknown',
    title: event.event_type,
    ...(detail === '' ? {} : { detail }),
    raw: event,
  }
}

export function liveEventsToTimeline(events: LiveEventPayload[]): TimelineEvent[] {
  return events.map(liveEventToTimelineEvent)
}
