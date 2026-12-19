import { EmptyState } from '../components/ui/EmptyState'
import { MonitoringPanel } from '../features/monitoring/MonitoringPanel'
import { RunEvaluationsPanel } from '../features/evaluation/RunEvaluationsPanel'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { useMonitoringScope } from '../features/monitoring/useMonitoringScope'
import '../features/monitoring/monitoring.css'
import '../features/reports/reports.css'

export function ReportsEvaluationsPage() {
  const { selected, runId, incidentId, onScope, onClearScope } = useMonitoringScope()
  const { run, detail } = selected

  return (
    <ReportsLayout
      selected={selected}
      runId={runId}
      incidentId={incidentId}
      onScope={onScope}
      onClearScope={onClearScope}
      hasRuns={selected.runs.length > 0}
    >
      {run === null ? (
        <EmptyState
          title="No run selected"
          description="Choose a run from the header or open the History tab."
        />
      ) : detail === null ? (
        <EmptyState title="Loading run details" description="Reading the selected run record." />
      ) : (
        <MonitoringPanel
          title="Policy evaluations"
          icon="compare"
          description="Evaluate the saved policy for this run and compare against recorded baselines."
        >
          <RunEvaluationsPanel
            runId={run.run_id}
            evaluations={detail.evaluations ?? []}
            checkpointCount={detail.checkpoints.length}
            runActive={run.active}
            onChanged={selected.reload}
          />
        </MonitoringPanel>
      )}
    </ReportsLayout>
  )
}
