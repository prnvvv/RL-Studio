import type { ReactNode } from 'react'
import { ApplicationShell } from '../../components/layout/ApplicationShell'
import { MonitoringRunHeader } from '../monitoring/MonitoringRunHeader'
import { useMonitoringScope } from '../monitoring/useMonitoringScope'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { ReportsTabs } from './ReportsTabs'
import type { SelectedRun } from '../../hooks/useSelectedRun'
import '../monitoring/monitoring.css'
import './reports.css'

interface ReportsLayoutProps {
  selected: SelectedRun
  runId: string | null
  incidentId: string | null
  onScope: (runId: string) => void
  onClearScope: () => void
  hasRuns: boolean
  children: ReactNode
}

export function ReportsLayout({
  selected,
  runId,
  incidentId,
  onScope,
  onClearScope,
  hasRuns,
  children,
}: ReportsLayoutProps) {
  return (
    <ApplicationShell>
      <div className="mon-page">
        <header className="mon-header">
          <div className="mon-header__top">
            <div>
              <p className="mon-eyebrow">Training analytics</p>
              <h1 className="mon-title">Reports</h1>
              <p className="mon-subtitle">
                Review recorded training outcomes for the selected run.
              </p>
            </div>
            <div className="rp-source">
              <StatusBadge
                label={hasRuns ? 'Project run history' : 'No data source'}
                tone="quiet"
              />
            </div>
          </div>
        </header>

        <MonitoringRunHeader
          selected={selected}
          runId={runId}
          onScope={onScope}
          onClearScope={onClearScope}
        />

        <ReportsTabs runId={runId} incidentId={incidentId} />

        {children}
      </div>
    </ApplicationShell>
  )
}

export { useMonitoringScope }
