import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { DataTableColumn } from '../components/ui/DataTable'
import { StatusBadge } from '../components/ui/StatusBadge'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { RunFilter } from '../features/reports/RunFilter'
import { RunHistoryTable } from '../features/reports/RunHistoryTable'
import { filterRuns, RunSummary } from '../features/reports/runHistory'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { reportsPath } from '../features/reports/ReportsTabs'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { formatUtcDate } from '../utils/datetime'
import '../features/monitoring/monitoring.css'
import '../features/reports/reports.css'

function statusTone(status: string | null): 'quiet' | 'neutral' | 'strong' {
  const value = status?.toLowerCase() ?? ''
  if (value === 'running' || value === 'active') return 'strong'
  if (value === 'completed') return 'neutral'
  return 'quiet'
}

function runStatusLabel(status: string | null): string {
  if (status === null) return 'Not recorded'
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function ReportsHistoryPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')

  const runs = selected.runs
  const rows = useMemo<RunSummary[]>(
    () =>
      runs.map((run) => ({
        id: run.run_id,
        agent:
          run.agent_name && run.agent_version != null
            ? `${run.agent_name} v${run.agent_version}`
            : run.agent_name,
        environment: run.environment_name,
        steps: run.total_timesteps === null ? null : String(run.total_timesteps),
        reward:
          typeof run.final_metrics.mean_reward === 'number'
            ? run.final_metrics.mean_reward.toFixed(2)
            : null,
        successRate:
          typeof run.final_metrics.success_rate === 'number'
            ? `${(run.final_metrics.success_rate * 100).toFixed(1)}%`
            : null,
        status: run.status,
        date: (() => {
          const ts = run.finished_at ?? run.started_at
          return ts ? (formatUtcDate(ts) ?? '—') : '—'
        })(),
      })),
    [runs],
  )

  const filteredRuns = useMemo(() => filterRuns(rows, query), [rows, query])
  const hasRuns = rows.length > 0
  const filterDisabled = !hasRuns
  const resultSummary = filterDisabled
    ? 'No runs loaded'
    : `${filteredRuns.length} of ${rows.length} ${rows.length === 1 ? 'run' : 'runs'} shown`

  const columns = useMemo<DataTableColumn<RunSummary>[]>(
    () => [
      {
        id: 'id',
        header: 'Run ID',
        render: (row) => row.id,
        mono: true,
        truncate: true,
        title: (row) => row.id,
      },
      {
        id: 'agent',
        header: 'Agent',
        render: (row) => row.agent ?? 'Not recorded',
        truncate: true,
        title: (row) => row.agent ?? 'Agent not recorded',
      },
      {
        id: 'environment',
        header: 'Environment',
        render: (row) => row.environment ?? 'Not recorded',
        truncate: true,
        title: (row) => row.environment ?? 'Environment not recorded',
      },
      { id: 'steps', header: 'Steps', align: 'right', render: (row) => row.steps ?? '—' },
      { id: 'reward', header: 'Final Reward', align: 'right', render: (row) => row.reward ?? '—' },
      {
        id: 'successRate',
        header: 'Success Rate',
        align: 'right',
        render: (row) => row.successRate ?? '—',
      },
      {
        id: 'status',
        header: 'Status',
        render: (row) => (
          <StatusBadge label={runStatusLabel(row.status)} tone={statusTone(row.status)} />
        ),
      },
      { id: 'date', header: 'Date', render: (row) => row.date ?? '—' },
    ],
    [],
  )

  return (
    <ReportsLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
      hasRuns={hasRuns}
    >
      <MonitoringPanel
        title="Run history"
        icon="history"
        description="Select a run to load its summary, evaluations, config, and artifacts."
        actions={
          <RunFilter
            label="Filter runs"
            value={query}
            onChange={setQuery}
            onReset={() => setQuery('')}
            placeholder="Search by ID, agent, environment, status"
            summary={resultSummary}
            scopeNote="Matches the loaded run history only."
            disabled={filterDisabled}
            disabledReason="No runs loaded. Once runs are recorded for this project, you can filter them here."
          />
        }
      >
        <RunHistoryTable
          caption="Run history"
          columns={columns}
          rows={filteredRuns}
          getRowId={(row) => row.id}
          rowAriaLabel={(row) => `Open report summary for ${row.id}`}
          onRowClick={(row) => {
            onScope(row.id)
            navigate(reportsPath('summary', row.id, new URLSearchParams(window.location.search)))
          }}
          empty={
            filterDisabled ? (
              <div className="rp-empty">
                <p className="rp-empty__title">No runs recorded for this project</p>
                <p className="rp-empty__body">
                  When this project has recorded runs, they will appear here.
                </p>
              </div>
            ) : (
              <div className="rp-empty">
                <p className="rp-empty__title">No runs match the current filter</p>
                <p className="rp-empty__body">
                  No run matches the filter. Clear the filter to see all runs.
                </p>
              </div>
            )
          }
        />
      </MonitoringPanel>
    </ReportsLayout>
  )
}
