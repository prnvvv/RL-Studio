import { Navigate, Routes, Route } from 'react-router-dom'
import { RouteErrorBoundary } from '../components/feedback/RouteErrorBoundary'
import { useActiveProject } from '../contexts/ActiveProjectContext'
import { HomePage } from '../pages/HomePage'
import { StudioPage } from '../pages/StudioPage'
import { ProjectsPage } from '../pages/ProjectsPage'
import { ProjectWorkspacePage } from '../pages/ProjectWorkspacePage'
import { MonitoringPage } from '../pages/MonitoringPage'
import { MonitoringEventsPage } from '../pages/MonitoringEventsPage'
import { MonitoringLogsPage } from '../pages/MonitoringLogsPage'
import { MonitoringAlertsPage } from '../pages/MonitoringAlertsPage'
import { MonitoringDiagnosticsPage } from '../pages/MonitoringDiagnosticsPage'
import { MonitoringHistoryPage } from '../pages/MonitoringHistoryPage'
import { MonitoringVerificationPage } from '../pages/MonitoringVerificationPage'
import { DiagnosisRecoveryPage } from '../pages/DiagnosisRecoveryPage'
import { ReportsSummaryPage } from '../pages/ReportsSummaryPage'
import { ReportsEvaluationsPage } from '../pages/ReportsEvaluationsPage'
import { ReportsConfigPage } from '../pages/ReportsConfigPage'
import { ReportsArtifactsPage } from '../pages/ReportsArtifactsPage'
import { ReportsHistoryPage } from '../pages/ReportsHistoryPage'
import { RunDetailPage } from '../pages/RunDetailPage'
import { SettingsPage } from '../pages/SettingsPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { LoginPage } from '../pages/LoginPage'

export function AppRouter() {
  const { activeProjectId } = useActiveProject()
  return (
    <RouteErrorBoundary>
      {/* Switching project remounts every page, so nothing fetched for one project can linger in another. */}
      <Routes key={activeProjectId ?? 'no-project'}>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
        <Route path="/studio" element={<StudioPage />} />
        {/* The old standalone training page is retired; the Studio workspace is where training runs. */}
        <Route path="/training" element={<Navigate to="/studio?view=training" replace />} />
        <Route path="/monitoring" element={<MonitoringPage />} />
        <Route path="/monitoring/events" element={<MonitoringEventsPage />} />
        <Route path="/monitoring/logs" element={<MonitoringLogsPage />} />
        <Route path="/monitoring/alerts" element={<MonitoringAlertsPage />} />
        <Route path="/monitoring/diagnostics" element={<MonitoringDiagnosticsPage />} />
        <Route path="/monitoring/history" element={<MonitoringHistoryPage />} />
        <Route path="/monitoring/verification" element={<MonitoringVerificationPage />} />
        <Route path="/diagnosis-recovery" element={<DiagnosisRecoveryPage />} />
        <Route path="/reports" element={<ReportsSummaryPage />} />
        <Route path="/reports/evaluations" element={<ReportsEvaluationsPage />} />
        <Route path="/reports/config" element={<ReportsConfigPage />} />
        <Route path="/reports/artifacts" element={<ReportsArtifactsPage />} />
        <Route path="/reports/history" element={<ReportsHistoryPage />} />
        <Route path="/reports/:runId" element={<RunDetailPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </RouteErrorBoundary>
  )
}
