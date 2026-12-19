import { NavLink, useSearchParams } from 'react-router-dom'

function reportsPath(
  tab: 'summary' | 'evaluations' | 'config' | 'artifacts' | 'history',
  runId: string | null,
  searchParams: URLSearchParams = new URLSearchParams(),
): string {
  const base =
    tab === 'summary'
      ? '/reports'
      : tab === 'evaluations'
        ? '/reports/evaluations'
        : tab === 'config'
          ? '/reports/config'
          : tab === 'artifacts'
            ? '/reports/artifacts'
            : '/reports/history'
  const params = new URLSearchParams()
  if (runId !== null && runId.trim() !== '') params.set('runId', runId)
  const incidentId = searchParams.get('incidentId')
  const evaluationId = searchParams.get('evaluationId')
  if (incidentId !== null && incidentId.trim() !== '') params.set('incidentId', incidentId)
  if (evaluationId !== null && evaluationId.trim() !== '') params.set('evaluationId', evaluationId)
  const q = params.toString()
  return q === '' ? base : `${base}?${q}`
}

interface ReportsTabsProps {
  runId: string | null
  incidentId?: string | null
}

export function ReportsTabs({ runId }: ReportsTabsProps) {
  const [searchParams] = useSearchParams()
  const tabs = [
    { id: 'summary', label: 'Summary', to: reportsPath('summary', runId, searchParams) },
    {
      id: 'evaluations',
      label: 'Evaluations',
      to: reportsPath('evaluations', runId, searchParams),
    },
    { id: 'config', label: 'Config', to: reportsPath('config', runId, searchParams) },
    { id: 'artifacts', label: 'Artifacts', to: reportsPath('artifacts', runId, searchParams) },
    { id: 'history', label: 'History', to: reportsPath('history', runId, searchParams) },
  ] as const

  return (
    <nav className="mon-tabs" aria-label="Reports views">
      {tabs.map((tab) => (
        <NavLink
          key={tab.id}
          to={tab.to}
          end={tab.id === 'summary'}
          className={({ isActive }) => `mon-tab${isActive ? ' mon-tab--active' : ''}`}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  )
}

export { reportsPath }
