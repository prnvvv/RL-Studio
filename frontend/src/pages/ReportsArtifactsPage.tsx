import { useState } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import '../features/monitoring/monitoring.css'
import '../features/reports/reports.css'

const NA = 'Not recorded'

function CopySha({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="rp-sha">
      <code className="rp-sha__value" title={value}>{`${value.slice(0, 16)}…`}</code>
      <button
        type="button"
        className="mon-inline-action rp-sha__copy"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          } catch {
            setCopied(false)
          }
        }}
        aria-label={`Copy SHA ${value.slice(0, 8)}`}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  )
}

export function ReportsArtifactsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  const { run, detail } = selected
  const checkpoints = detail?.checkpoints ?? []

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
          title="Checkpoints and artifacts"
          icon="layers"
          description="Recorded checkpoints for the selected run."
        >
          {checkpoints.length === 0 ? (
            <EmptyState
              title="No checkpoints recorded"
              description="No checkpoint artifacts were recorded for this run."
            />
          ) : (
            <div className="mon-table-wrap">
              <table className="mon-table rp-artifacts-table">
                <thead>
                  <tr>
                    <th>Checkpoint</th>
                    <th>Step</th>
                    <th>Reason</th>
                    <th>SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {checkpoints.map((c, i) => {
                    const rec = c as Record<string, unknown>
                    const sha = typeof rec['sha256'] === 'string' ? (rec['sha256'] as string) : null
                    return (
                      <tr key={String(rec['checkpoint_id'] ?? i)}>
                        <td className="rp-mono">{String(rec['checkpoint_id'] ?? NA)}</td>
                        <td>{rec['timestep'] === undefined ? NA : String(rec['timestep'])}</td>
                        <td>
                          {rec['reason'] === undefined || rec['reason'] === null
                            ? NA
                            : String(rec['reason'])}
                        </td>
                        <td>{sha ? <CopySha value={sha} /> : NA}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </MonitoringPanel>
      )}
    </ReportsLayout>
  )
}
