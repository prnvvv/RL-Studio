interface ObservabilityPagerProps {
  total: number
  limit: number
  offset: number
  onChange: (offset: number) => void
}

export function ObservabilityPager({ total, limit, offset, onChange }: ObservabilityPagerProps) {
  const first = total === 0 ? 0 : offset + 1
  const last = Math.min(total, offset + limit)
  const previous = Math.max(0, offset - limit)
  const next = offset + limit
  return (
    <div className="obs-pager" aria-label="Pagination">
      <span>{`Showing ${first}-${last} of ${total}`}</span>
      <button
        type="button"
        className="mon-button mon-button--small"
        disabled={offset === 0}
        onClick={() => onChange(previous)}
      >
        Previous
      </button>
      <button
        type="button"
        className="mon-button mon-button--small"
        disabled={next >= total}
        onClick={() => onChange(next)}
      >
        Next
      </button>
    </div>
  )
}
