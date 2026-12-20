import { Link } from 'react-router-dom'
import { DataTable, type DataTableColumn } from '../../components/ui/DataTable'
import type {
  AlertRecord,
  ConfigurationDifference,
  DecisionRecord,
  DiagnosticReport,
  LogRecord,
} from '../../schemas/observability'
import { monitoringPath } from './monitoringRoute'
import { formatNumber, formatUtcStamp, severityLabel } from './observabilityPresentation'

function jsonText(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2)
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

function MonoTime({ value }: { value: string }) {
  return <span className="obs-mono">{formatUtcStamp(value)}</span>
}

function Severity({ value }: { value: string }) {
  return (
    <span className={`obs-severity obs-severity--${value.toLowerCase()}`}>
      {severityLabel(value)}
    </span>
  )
}

interface LogTableProps {
  rows: LogRecord[]
  selectedId?: string | null
  onSelect?: (logId: string) => void
}

export function LogTable({ rows, selectedId = null, onSelect }: LogTableProps) {
  const columns: DataTableColumn<LogRecord>[] = [
    {
      id: 'timestamp',
      header: 'Recorded (UTC)',
      mono: true,
      render: (row) => <MonoTime value={row.timestamp} />,
    },
    { id: 'severity', header: 'Severity', render: (row) => <Severity value={row.severity} /> },
    {
      id: 'component',
      header: 'Component',
      render: (row) => <span className="obs-mono">{row.component}</span>,
    },
    {
      id: 'message',
      header: 'Message',
      truncate: true,
      title: (row) => row.message,
      render: (row) => row.message,
    },
    {
      id: 'run',
      header: 'Correlation',
      render: (row) => (
        <Link to={monitoringPath('logs', row.run_id)} className="obs-link">
          {row.correlation_id}
        </Link>
      ),
    },
    {
      id: 'inspect',
      header: 'Inspect',
      render: (row) =>
        onSelect === undefined ? (
          <span className="obs-muted">—</span>
        ) : (
          <button
            type="button"
            className="mon-button mon-button--small"
            aria-pressed={selectedId === row.log_id}
            onClick={() => onSelect(row.log_id)}
          >
            Details
          </button>
        ),
    },
  ]
  return (
    <DataTable
      caption="Recorded log entries"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.log_id}
      empty="No log entries were returned for this filter."
    />
  )
}

export function AlertTable({ rows }: { rows: AlertRecord[] }) {
  const columns: DataTableColumn<AlertRecord>[] = [
    {
      id: 'timestamp',
      header: 'Recorded (UTC)',
      mono: true,
      render: (row) => <MonoTime value={row.timestamp} />,
    },
    { id: 'severity', header: 'Severity', render: (row) => <Severity value={row.severity} /> },
    {
      id: 'metric',
      header: 'Metric',
      render: (row) => <span className="obs-mono">{row.metric}</span>,
    },
    {
      id: 'value',
      header: 'Observed / threshold',
      align: 'right',
      mono: true,
      render: (row) => `${formatNumber(row.value, 4)} / ${formatNumber(row.threshold, 4)}`,
    },
    {
      id: 'message',
      header: 'Explanation',
      truncate: true,
      title: (row) => row.message,
      render: (row) => row.message,
    },
    { id: 'count', header: 'In window', align: 'right', render: (row) => String(row.occurrences) },
    {
      id: 'run',
      header: 'Correlation',
      render: (row) => (
        <Link to={monitoringPath('logs', row.run_id)} className="obs-link">
          {row.correlation_id}
        </Link>
      ),
    },
  ]
  return (
    <DataTable
      caption="Recorded threshold alerts"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.alert_id}
      empty="No threshold alerts were recorded for this run."
    />
  )
}

export function DiagnosticTable({ rows }: { rows: DiagnosticReport[] }) {
  const columns: DataTableColumn<DiagnosticReport>[] = [
    {
      id: 'timestamp',
      header: 'Recorded (UTC)',
      mono: true,
      render: (row) => <MonoTime value={row.timestamp} />,
    },
    { id: 'severity', header: 'Severity', render: (row) => <Severity value={row.severity} /> },
    { id: 'status', header: 'Status', render: (row) => row.status },
    {
      id: 'summary',
      header: 'Summary',
      truncate: true,
      title: (row) => row.summary,
      render: (row) => row.summary,
    },
    {
      id: 'causes',
      header: 'Candidate causes',
      render: (row) => (row.causes.length === 0 ? 'Not identified' : row.causes.join('; ')),
    },
    {
      id: 'evidence',
      header: 'Evidence',
      render: (row) =>
        row.evidence.length === 0 ? (
          <span className="obs-muted">None recorded</span>
        ) : (
          <details className="obs-details">
            <summary>{row.evidence.length} item(s)</summary>
            <pre className="obs-json">{jsonText(row.evidence)}</pre>
          </details>
        ),
    },
  ]
  return (
    <DataTable
      caption="Diagnostic reports"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.report_id}
      empty="No diagnostic reports were recorded for this run."
    />
  )
}

export function ConfigurationDifferenceTable({ rows }: { rows: ConfigurationDifference[] }) {
  const columns: DataTableColumn<ConfigurationDifference>[] = [
    {
      id: 'path',
      header: 'Configuration path',
      mono: true,
      render: (row) => row.path,
    },
    {
      id: 'expected',
      header: 'Catalog snapshot',
      render: (row) => <pre className="obs-json">{jsonText(row.expected)}</pre>,
    },
    {
      id: 'actual',
      header: 'Persisted run',
      render: (row) => <pre className="obs-json">{jsonText(row.actual)}</pre>,
    },
  ]
  return (
    <DataTable
      caption="Configuration differences"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.path}
      empty="The persisted run configuration matches the catalog snapshot."
    />
  )
}

export function DecisionTable({ rows }: { rows: DecisionRecord[] }) {
  const columns: DataTableColumn<DecisionRecord>[] = [
    {
      id: 'timestamp',
      header: 'Recorded (UTC)',
      mono: true,
      render: (row) => <MonoTime value={row.timestamp} />,
    },
    {
      id: 'step',
      header: 'Step',
      align: 'right',
      mono: true,
      render: (row) => `${row.episode}.${row.episode_step} (${row.step_index})`,
    },
    {
      id: 'source',
      header: 'Source',
      render: (row) => row.source,
    },
    {
      id: 'reward',
      header: 'Reward',
      align: 'right',
      mono: true,
      render: (row) => formatNumber(row.reward, 4),
    },
    {
      id: 'transition',
      header: 'Transition',
      render: (row) =>
        `${row.terminated ? 'terminated' : ''}${row.terminated && row.truncated ? ', ' : ''}${row.truncated ? 'truncated' : ''}` ||
        'continues',
    },
    {
      id: 'record',
      header: 'Record',
      render: (row) => (
        <details className="obs-details">
          <summary>Observation / action</summary>
          <pre className="obs-json">
            {jsonText({
              observation: row.observation,
              action: row.action,
              next: row.next_observation,
              chaos: row.chaos,
            })}
          </pre>
        </details>
      ),
    },
  ]
  return (
    <DataTable
      caption="Recorded decisions"
      columns={columns}
      rows={rows}
      getRowId={(row) => String(row.step_index)}
      empty="No decisions were recorded for this filter."
    />
  )
}

export function LogDetailBody({ row }: { row: LogRecord }) {
  return (
    <div className="obs-log-detail">
      <dl className="obs-detail-grid">
        <div>
          <dt>Log id</dt>
          <dd className="obs-mono">{row.log_id}</dd>
        </div>
        <div>
          <dt>Correlation</dt>
          <dd className="obs-mono">{row.correlation_id}</dd>
        </div>
        <div>
          <dt>Run</dt>
          <dd className="obs-mono">{row.run_id}</dd>
        </div>
        <div>
          <dt>Component</dt>
          <dd className="obs-mono">{row.component}</dd>
        </div>
        <div>
          <dt>Event type</dt>
          <dd className="obs-mono">{row.event_type}</dd>
        </div>
        <div>
          <dt>Recorded</dt>
          <dd>{formatUtcStamp(row.timestamp)}</dd>
        </div>
      </dl>
      <p className="obs-message">{row.message}</p>
      <details className="obs-details" open>
        <summary>Structured details</summary>
        <pre className="obs-json">{jsonText(row.details)}</pre>
      </details>
      {row.stack_trace === null ? null : (
        <details className="obs-details">
          <summary>Stack trace</summary>
          <pre className="obs-json">{row.stack_trace}</pre>
        </details>
      )}
    </div>
  )
}
