import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ApplicationShell } from '../../components/layout/ApplicationShell'
import { MonitoringRunHeader } from './MonitoringRunHeader'
import { MonitoringTabs } from './MonitoringTabs'
import { monitoringSearch } from './monitoringRoute'
import type { SelectedRun } from '../../hooks/useSelectedRun'
import { MonitoringIcon } from './MonitoringPanel'
import './monitoring.css'

interface MonitoringLayoutProps {
  selected: SelectedRun
  runId: string | null
  incidentId: string | null
  onScope: (runId: string) => void
  onClearScope: () => void
  children: ReactNode
}

export function MonitoringLayout({
  selected,
  runId,
  incidentId,
  onScope,
  onClearScope,
  children,
}: MonitoringLayoutProps) {
  const runSuffix = monitoringSearch(runId, null)
  const bothSuffix = monitoringSearch(runId, incidentId)

  return (
    <ApplicationShell>
      <div className="mon-page">
        <header className="mon-header">
          <div className="mon-header__top">
            <div>
              <p className="mon-eyebrow">System monitoring</p>
              <h1 className="mon-title">Monitoring</h1>
              <p className="mon-subtitle">
                Run status, live metrics, and execution events for the selected run.
              </p>
            </div>
            <nav className="mon-related" aria-label="Related views" role="region">
              <span className="mon-related__label">
                <MonitoringIcon name="link" className="mon-related__icon" />
                Related
              </span>
              <Link to={`/training${runSuffix}`}>Training dashboard</Link>
              <Link to={`/diagnosis-recovery${bothSuffix}`}>Diagnosis &amp; Recovery</Link>
              <Link to={`/reports${bothSuffix}`}>Reports</Link>
            </nav>
          </div>
        </header>

        <MonitoringRunHeader
          selected={selected}
          runId={runId}
          onScope={onScope}
          onClearScope={onClearScope}
        />

        {incidentId !== null ? (
          <p className="mon-incident">
            Incident scope <code>{incidentId}</code> is carried from the link that opened this page.{' '}
            <Link to={`/diagnosis-recovery?incidentId=${encodeURIComponent(incidentId)}`}>
              open the incident record
            </Link>
            .
          </p>
        ) : null}

        <MonitoringTabs runId={runId} incidentId={incidentId} />

        {children}
      </div>
    </ApplicationShell>
  )
}
