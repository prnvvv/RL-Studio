import type { ReactNode } from 'react'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton'
import { StaleDataNotice } from '../../components/ui/StaleDataNotice'
import type { ServiceQuery } from '../../hooks/useServiceQuery'

interface ObservabilityQueryStateProps<T> {
  query: ServiceQuery<T>
  children: (data: T) => ReactNode
  /** A successful response with no records: render EmptyState instead of children. */
  isEmpty?: (data: T) => boolean
  emptyTitle?: string
  emptyDescription?: string
  loadingRows?: number
  staleSubject?: string
}

/**
 * One honest state renderer for every observability read.
 *
 * Loading, empty, failed and stale are distinct. A failed request that already
 * had data keeps that data visible but marks it stale instead of pretending
 * the refresh succeeded.
 */
export function ObservabilityQueryState<T>({
  query,
  children,
  isEmpty,
  emptyTitle = 'Nothing recorded yet',
  emptyDescription = 'The backend returned a successful response with no records for this scope.',
  loadingRows = 3,
  staleSubject,
}: ObservabilityQueryStateProps<T>) {
  const state = query.state

  if (state.state === 'loading') return <LoadingSkeleton rows={loadingRows} />

  if (state.state === 'error') {
    if (state.data !== null && (isEmpty === undefined || !isEmpty(state.data))) {
      return (
        <>
          <StaleDataNotice subject={staleSubject} />
          <div style={{ marginTop: 'var(--space-3)' }}>{children(state.data)}</div>
        </>
      )
    }
    const description = [state.error.message, state.error.detail]
      .filter((part): part is string => typeof part === 'string' && part !== '')
      .join(' ')
    return (
      <ErrorState
        title="Could not load monitoring data"
        description={description}
        action={
          <button type="button" className="mon-button mon-button--small" onClick={query.reload}>
            Retry
          </button>
        }
      />
    )
  }

  if (isEmpty?.(state.data)) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />
  }

  return <>{children(state.data)}</>
}
