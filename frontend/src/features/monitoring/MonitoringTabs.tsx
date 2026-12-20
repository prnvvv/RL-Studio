import { NavLink } from 'react-router-dom'
import { monitoringPath } from './monitoringRoute'

interface MonitoringTabsProps {
  runId: string | null
  incidentId: string | null
}

export function MonitoringTabs({ runId, incidentId }: MonitoringTabsProps) {
  const tabs = [
    { id: 'overview', label: 'Overview', to: monitoringPath('overview', runId, incidentId) },
    { id: 'events', label: 'Events', to: monitoringPath('events', runId, incidentId) },
    { id: 'logs', label: 'Logs', to: monitoringPath('logs', runId, incidentId) },
    { id: 'alerts', label: 'Alerts', to: monitoringPath('alerts', runId, incidentId) },
    {
      id: 'diagnostics',
      label: 'Diagnostics',
      to: monitoringPath('diagnostics', runId, incidentId),
    },
    { id: 'history', label: 'History', to: monitoringPath('history', runId, incidentId) },
    {
      id: 'verification',
      label: 'Verification',
      to: monitoringPath('verification', runId, incidentId),
    },
  ] as const

  return (
    <nav className="mon-tabs" aria-label="Monitoring views">
      {tabs.map((tab) => (
        <NavLink
          key={tab.id}
          to={tab.to}
          end={tab.id === 'overview'}
          className={({ isActive }) => `mon-tab${isActive ? ' mon-tab--active' : ''}`}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  )
}
