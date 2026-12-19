import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useSelectedRun } from '../../hooks/useSelectedRun'

export function useMonitoringScope() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selected = useSelectedRun()
  const runParam = searchParams.get('runId')
  const runId = runParam !== null && runParam.trim() !== '' ? runParam : null
  const incidentParam = searchParams.get('incidentId')
  const incidentId = incidentParam !== null && incidentParam.trim() !== '' ? incidentParam : null

  const onScope = useCallback(
    (nextRunId: string) => {
      const params = new URLSearchParams(searchParams)
      params.set('runId', nextRunId)
      setSearchParams(params)
    },
    [searchParams, setSearchParams],
  )

  const onClearScope = useCallback(() => {
    const params = new URLSearchParams(searchParams)
    params.delete('runId')
    setSearchParams(params)
  }, [searchParams, setSearchParams])

  return { selected, runId, incidentId, searchParams, onScope, onClearScope }
}
