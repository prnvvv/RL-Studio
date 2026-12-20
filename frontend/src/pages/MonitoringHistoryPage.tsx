import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { DataTable, type DataTableColumn } from '../components/ui/DataTable'
import { EmptyState } from '../components/ui/EmptyState'
import {
  ConfigurationDifferenceTable,
  DecisionTable,
} from '../features/monitoring/ObservabilityTables'
import { ObservabilityPager } from '../features/monitoring/ObservabilityPager'
import { ObservabilityQueryState } from '../features/monitoring/ObservabilityQueryState'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { NoRunSelected } from '../features/monitoring/NoRunSelected'
import {
  formatNumber,
  formatPercent,
  formatUtcStamp,
} from '../features/monitoring/observabilityPresentation'
import { monitoringPath } from '../features/monitoring/monitoringRoute'
import {
  useRunConfiguration,
  useRunDecisions,
} from '../features/monitoring/useObservabilityQueries'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import { useServiceQuery } from '../hooks/useServiceQuery'
import type { RunListQuery, TrainingRun } from '../services/trainingHistory'
import { createTrainingHistoryService } from '../services/trainingHistory'

const PAGE_SIZE = 50
const STATUSES = [
  'queued',
  'initializing',
  'running',
  'paused',
  'stopping',
  'completed',
  'stopped',
  'failed',
  'interrupted',
]

function RunHistory({
  projectId,
  onScope,
}: {
  projectId: string
  onScope: (runId: string) => void
}) {
  const service = useMemo(createTrainingHistoryService, [])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [filters, setFilters] = useState<{ q: string; status: string }>({ q: '', status: '' })
  const [offset, setOffset] = useState(0)
  const query = useMemo<RunListQuery>(
    () => ({
      sort: 'recent',
      q: filters.q === '' ? undefined : filters.q,
      status: filters.status === '' ? undefined : filters.status,
      limit: PAGE_SIZE,
      offset,
    }),
    [filters.q, filters.status, offset],
  )
  const history = useServiceQuery(
    (signal) => service.listRuns(projectId, query, signal),
    [service, projectId, query],
  )

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFilters({ q: search, status })
    setOffset(0)
  }

  const columns: DataTableColumn<TrainingRun>[] = [
    {
      id: 'run',
      header: 'Run',
      render: (row) => (
        <div className="obs-rule-name">
          <Link to={monitoringPath('overview', row.run_id)} className="obs-link obs-mono">
            {row.run_id}
          </Link>
          <span className="obs-muted">{row.name ?? 'Unnamed run'}</span>
        </div>
      ),
    },
    {
      id: 'experiment',
      header: 'Experiment',
      render: (row) => (
        <div className="obs-rule-name">
          <span>{row.experiment_name ?? 'No experiment'}</span>
          <span className="obs-muted">
            {row.agent_name ?? row.algorithm ?? 'agent not recorded'}
          </span>
        </div>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      render: (row) => <span className="obs-mono">{row.status}</span>,
    },
    {
      id: 'reward',
      header: 'Mean reward',
      align: 'right',
      mono: true,
      render: (row) => formatNumber(row.final_metrics.mean_reward ?? null),
    },
    {
      id: 'success',
      header: 'Success',
      align: 'right',
      mono: true,
      render: (row) => formatPercent(row.final_metrics.success_rate ?? null),
    },
    {
      id: 'episodes',
      header: 'Episodes / steps',
      align: 'right',
      mono: true,
      render: (row) => `${row.total_episodes ?? '—'} / ${row.total_timesteps ?? '—'}`,
    },
    {
      id: 'started',
      header: 'Started (UTC)',
      mono: true,
      render: (row) => formatUtcStamp(row.started_at),
    },
    {
      id: 'action',
      header: 'Action',
      render: (row) => (
        <div className="obs-row-actions">
          <button
            type="button"
            className="mon-button mon-button--small"
            onClick={() => onScope(row.run_id)}
          >
            Scope
          </button>
          <Link className="mon-button mon-button--small" to={`/reports/${row.run_id}`}>
            Report
          </Link>
        </div>
      ),
    },
  ]

  return (
    <MonitoringPanel
      title="Experiment history"
      icon="history"
      description="Persisted training runs for the active project. Filtering is handled by the history API."
    >
      <form className="mon-filters obs-form" onSubmit={submit}>
        <label className="mon-filter">
          <span className="mon-filter__label">Search</span>
          <input
            className="mon-filter__input"
            value={search}
            maxLength={120}
            placeholder="Run id, agent, environment"
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
        <label className="mon-filter">
          <span className="mon-filter__label">Status</span>
          <select
            className="mon-filter__input"
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value)}
          >
            <option value="">All statuses</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <div className="obs-form__actions">
          <button type="submit" className="mon-button">
            Apply filters
          </button>
        </div>
      </form>

      <ObservabilityQueryState
        query={history}
        isEmpty={(page) => page.items.length === 0}
        emptyTitle="No training runs recorded"
        emptyDescription="This project has no training runs matching the filter."
        loadingRows={6}
        staleSubject="Experiment history"
      >
        {(page) => (
          <>
            <DataTable
              caption="Experiment history"
              columns={columns}
              rows={page.items}
              getRowId={(row) => row.run_id}
              empty="No training runs were returned."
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
  )
}

function ScopedRunEvidence({ runId }: { runId: string }) {
  const configuration = useRunConfiguration(runId, false)
  const decisions = useRunDecisions(runId, { limit: 100 }, false)
  return (
    <div className="obs-two-column">
      <MonitoringPanel
        title="Configuration comparison"
        icon="compare"
        description="Catalog snapshot versus the configuration stored with this run."
      >
        <ObservabilityQueryState query={configuration} staleSubject="Configuration comparison">
          {(comparison) =>
            comparison.available ? (
              <>
                <p className="obs-hint">
                  {`Environment version in the run: ${comparison.actual_environment_version ?? 'not recorded'}.`}
                </p>
                <ConfigurationDifferenceTable rows={comparison.differences} />
              </>
            ) : (
              <EmptyState
                title="No persisted configuration to compare"
                description="This run has no trajectory record or catalog snapshot, so no comparison is possible."
              />
            )
          }
        </ObservabilityQueryState>
      </MonitoringPanel>

      <MonitoringPanel
        title="Recorded decisions"
        icon="layers"
        description="Steps persisted by the studio trajectory recorder for this run."
      >
        <ObservabilityQueryState
          query={decisions}
          isEmpty={(page) => page.items.length === 0}
          emptyTitle="No decisions recorded"
          emptyDescription="No step records were persisted for this run."
          staleSubject="Recorded decisions"
        >
          {(page) => <DecisionTable rows={page.items} />}
        </ObservabilityQueryState>
      </MonitoringPanel>
    </div>
  )
}

interface HistoryContentProps {
  projectId: string | null
  runId: string | null
  onScope: (runId: string) => void
}

function HistoryContent({ projectId, runId, onScope }: HistoryContentProps) {
  return (
    <>
      {projectId === null ? (
        <MonitoringPanel title="Experiment history" icon="history">
          <EmptyState
            title="No project is open"
            description="Open a project to read its persisted training runs."
          />
        </MonitoringPanel>
      ) : (
        <RunHistory projectId={projectId} onScope={onScope} />
      )}

      <MonitoringPanel title="Scoped run evidence" icon="link">
        {runId === null ? <NoRunSelected /> : <ScopedRunEvidence runId={runId} />}
      </MonitoringPanel>
    </>
  )
}

export function MonitoringHistoryPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  return (
    <MonitoringLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
    >
      <HistoryContent projectId={selected.projectId} runId={runId} onScope={onScope} />
    </MonitoringLayout>
  )
}
