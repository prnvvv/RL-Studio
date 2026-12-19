import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { SelectedRun } from '../../hooks/useSelectedRun'
import { RunScopeField } from './RunScopeField'
import { reasonLabel, runLabel } from '../trainingHistory/RunContextBar'

interface MonitoringRunHeaderProps {
  selected: SelectedRun
  runId: string | null
  onScope: (runId: string) => void
  onClearScope: () => void
}

const SCOPE_FORM_ID = 'monitor-run-scope'

/** Compact run header: selector + status facts + collapsed run-id switcher. */
export function MonitoringRunHeader({
  selected,
  runId,
  onScope,
  onClearScope,
}: MonitoringRunHeaderProps) {
  const [editing, setEditing] = useState(false)
  const { status, run, runs, projectId } = selected

  if (status === 'no-project') {
    return (
      <section className="mon-runbar" aria-label="Training run context">
        <p className="mon-runbar__message">
          No project is open, so there is no training history to show.{' '}
          <Link to="/projects">Open a project</Link>.
        </p>

        <div className="mon-runbar__meta">
          <div className="mon-runbar__idrow">
            <span className="mon-runbar__idlabel">Run ID</span>
            <code className="mon-runbar__id" title={runId ?? undefined}>{runId ?? '—'}</code>
            {runId === null ? null : (
              <button type="button" className="mon-button mon-button--small" onClick={onClearScope}>
                Clear run scope
              </button>
            )}
          </div>
        </div>
      </section>
    )
  }
  if (status === 'empty') {
    return (
      <section className="mon-runbar" aria-label="Training run context">
        <p className="mon-runbar__message" role="status">
          No training runs yet in this project.{' '}
          <Link to="/studio?view=training">Train an agent in Studio</Link> and its run will be
          available on every page.
        </p>
      </section>
    )
  }
  if (status === 'invalid') {
    return (
      <section className="mon-runbar" aria-label="Training run context">
        <p className="mon-runbar__message" role="alert">
          Run <code>{selected.runId}</code> is not available in this project.
        </p>
        <button type="button" className="mon-button" onClick={selected.useLatest}>
          Use the latest run
        </button>
      </section>
    )
  }
  if (status === 'error') {
    return (
      <section className="mon-runbar" aria-label="Training run context">
        <p className="mon-runbar__message" role="alert">
          The project&apos;s training history could not be loaded.
        </p>
        <button type="button" className="mon-button" onClick={selected.reload}>
          Retry
        </button>
      </section>
    )
  }

  const options =
    runs.some((r) => r.run_id === selected.runId) || run === null ? runs : [run, ...runs]
  const reason = run === null ? null : reasonLabel(run)
  const agent = run?.agent_name ?? run?.algorithm ?? 'Not recorded'
  const env = run?.environment_config_name ?? run?.environment_name ?? 'Not recorded'
  const duration =
    run?.duration_seconds != null && Number.isFinite(run.duration_seconds)
      ? `${run.duration_seconds.toFixed(1)}s`
      : null

  return (
    <section className="mon-runbar" aria-label="Training run context">
      <div className="mon-runbar__main">
        <div className="mon-runbar__select">
          <label htmlFor="th-run-select" className="mon-runbar__label">
            Training run
          </label>
          <select
            id="th-run-select"
            className="mon-runbar__select-input"
            value={selected.runId ?? ''}
            disabled={status === 'loading' && run === null}
            onChange={(event) => selected.select(event.target.value)}
          >
            {selected.runId === null ? <option value="">Resolving the latest runâ€¦</option> : null}
            {options.map((r) => (
              <option key={r.run_id} value={r.run_id}>
                {runLabel(r)}
              </option>
            ))}
          </select>
        </div>

        <dl className="mon-runbar__facts" aria-label="Run summary">
          <div>
            <dt>Status</dt>
            <dd>
              {run === null ? (
                <span className="mon-runbar__muted">Loadingâ€¦</span>
              ) : (
                <span className={`th-status th-status--${run.status}`}>{run.status}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Agent</dt>
            <dd>{run === null ? 'Loadingâ€¦' : agent}</dd>
          </div>
          <div>
            <dt>Environment</dt>
            <dd>{run === null ? 'Loadingâ€¦' : env}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{duration ?? 'Not recorded'}</dd>
          </div>
          {reason === null ? null : (
            <div>
              <dt>Ended</dt>
              <dd>{reason}</dd>
            </div>
          )}
        </dl>
      </div>

      <div className="mon-runbar__meta">
        <div className="mon-runbar__idrow">
          <span className="mon-runbar__idlabel">Run ID</span>
          <code className="mon-runbar__id" title={runId ?? undefined}>
            {runId ?? 'â€”'}
          </code>
          <button
            type="button"
            className="mon-button mon-button--small"
            aria-expanded={editing}
            aria-controls="mon-runid-popover"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? 'Close' : 'Change run ID'}
          </button>
          {runId === null ? null : (
            <button type="button" className="mon-button mon-button--small" onClick={onClearScope}>
              Clear run scope
            </button>
          )}
        </div>
        {editing ? (
          <div id="mon-runid-popover" className="mon-runbar__popover">
            <div className="mon-runid">
              <RunScopeField
                formId={SCOPE_FORM_ID}
                value={runId ?? ''}
                onSubmit={(next) => {
                  onScope(next)
                  setEditing(false)
                }}
                label="Run identifier"
                hint="Use the identifier the run was started with."
                submitLabel="Use run"
              />
            </div>
          </div>
        ) : null}
        {projectId === null ? null : (
          <Link className="mon-runbar__history" to={`/projects/${projectId}#training-history`}>
            Training history
          </Link>
        )}
      </div>
    </section>
  )
}
