import { useEffect, useState } from 'react'

type SystemStatus = {
  groq: boolean
  clerk: boolean
  websocket: boolean
}

const DEFAULT_STATUS: SystemStatus = { groq: false, clerk: false, websocket: false }

export function SystemStatusStrip() {
  const [status, setStatus] = useState<SystemStatus | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/v1/system/status')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('status unavailable'))))
      .then((data: Partial<SystemStatus>) => {
        if (cancelled) return
        setStatus({
          groq: data.groq === true,
          clerk: data.clerk === true,
          websocket: data.websocket === true,
        })
      })
      .catch(() => {
        if (!cancelled) setStatus(DEFAULT_STATUS)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const items: Array<[string, boolean]> = [
    ['Groq', status?.groq === true],
    ['Clerk', status?.clerk === true],
    ['WebSocket', status?.websocket === true],
  ]

  return (
    <div
      aria-label="Runtime configuration status"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'var(--space-2) var(--space-4)',
        alignItems: 'center',
        fontSize: 'var(--text-xs)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <span
        style={{ color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}
      >
        Runtime
      </span>
      {items.map(([name, ok]) => (
        <span key={name} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <span
            aria-hidden="true"
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              background: ok ? 'var(--status-success, #3fb950)' : 'var(--border-primary)',
              boxShadow: ok ? '0 0 0 2px rgba(63,185,80,0.12)' : 'none',
            }}
          />
          <span style={{ color: 'var(--text-secondary)' }}>{name}</span>
          <span style={{ color: ok ? 'var(--text-primary)' : 'var(--text-muted)' }}>
            {status ? (ok ? 'Configured' : 'Unavailable') : 'Checking…'}
          </span>
        </span>
      ))}
    </div>
  )
}
