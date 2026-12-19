import { EmptyState } from '../components/ui/EmptyState'
import { MonitoringLayout } from '../features/monitoring/MonitoringLayout'
import { ProjectIntentPanel } from '../features/projects/ProjectIntentPanel'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'

export function MonitoringVerificationPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()

  return (
    <MonitoringLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
    >
      {selected.projectId === null ? (
        <EmptyState
          title="No project selected"
          description="Open a project to manage expectations and verify them against a run."
        />
      ) : (
        <ProjectIntentPanel projectId={selected.projectId} selectedRunId={selected.runId} />
      )}
    </MonitoringLayout>
  )
}
