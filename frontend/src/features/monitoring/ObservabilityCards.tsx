import { UnavailableState } from '../../components/ui/UnavailableState'
import { StatusBadge } from '../../components/ui/StatusBadge'
import type { ResourceSample, HealthSnapshot } from '../../schemas/observability'
import type { ObservabilityPage } from '../../schemas/observability'
import type { ServiceQuery } from '../../hooks/useServiceQuery'
import { ObservabilityQueryState } from './ObservabilityQueryState'
import { formatBytes, formatPercentValue, formatUtcStamp } from './observabilityPresentation'

interface ResourceCardsProps {
  query: ServiceQuery<ObservabilityPage<ResourceSample>>
}

function ResourceValue({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="obs-resource">
      <span className="obs-resource__label">{label}</span>
      <strong className="obs-resource__value">{value}</strong>
      {note === undefined ? null : <span className="obs-resource__note">{note}</span>}
    </div>
  )
}

export function ResourceCards({ query }: ResourceCardsProps) {
  return (
    <ObservabilityQueryState
      query={query}
      isEmpty={(page) => page.items.length === 0}
      emptyTitle="No resource samples recorded"
      emptyDescription="Process metrics are sampled only while this run is active. Nothing has been persisted for this scope."
      staleSubject="Resource samples"
    >
      {(page) => {
        const sample = page.items[0]
        const gpuReason = typeof sample.metadata.reason === 'string' ? sample.metadata.reason : null
        return (
          <>
            <p className="obs-sample-meta">
              {`Latest sample ${formatUtcStamp(sample.timestamp)} · ${page.total} recorded sample${page.total === 1 ? '' : 's'} · source ${sample.source}`}
            </p>
            <div className="obs-resource-grid">
              <ResourceValue
                label="CPU"
                value={formatPercentValue(sample.cpu.percent, 1)}
                note={`Process basis · ${sample.cpu.basis || 'unknown'}`}
              />
              <ResourceValue
                label="Memory"
                value={formatPercentValue(sample.memory.percent, 1)}
                note={`${formatBytes(sample.memory.used_bytes)} of ${formatBytes(sample.memory.total_bytes)}`}
              />
              <div className="obs-resource">
                <span className="obs-resource__label">GPU</span>
                {sample.gpu.available ? (
                  <>
                    <strong className="obs-resource__value">
                      {formatPercentValue(sample.gpu.utilization_percent, 0)}
                    </strong>
                    <span className="obs-resource__note">
                      {`${sample.gpu.count} device${sample.gpu.count === 1 ? '' : 's'} · memory ${formatPercentValue(sample.gpu.memory_percent, 0)}`}
                    </span>
                  </>
                ) : (
                  <UnavailableState
                    title="No GPU telemetry"
                    description={
                      gpuReason === 'disabled_by_configuration'
                        ? 'GPU sampling is disabled by configuration.'
                        : 'No GPU device or sampler response was available; no value is inferred.'
                    }
                  />
                )}
              </div>
            </div>
          </>
        )
      }}
    </ObservabilityQueryState>
  )
}

interface HealthChecksPanelProps {
  query: ServiceQuery<HealthSnapshot>
}

export function HealthChecksPanel({ query }: HealthChecksPanelProps) {
  return (
    <ObservabilityQueryState query={query} staleSubject="Health assessment">
      {(health) => (
        <div className="obs-health">
          <div className="obs-health__summary">
            <StatusBadge label={health.status} tone="neutral" glyph="dot" />
            <span className="obs-health__score">
              {health.score === null ? 'Score not available' : `Health score ${health.score}/100`}
            </span>
            <span className="obs-health__asof">Recorded {formatUtcStamp(health.as_of)}</span>
          </div>
          <dl className="obs-checks">
            {health.checks.map((check) => (
              <div key={check.name}>
                <dt>{check.name.replace(/_/g, ' ')}</dt>
                <dd>
                  <StatusBadge label={check.status} tone="quiet" />
                  <span>{check.detail}</span>
                </dd>
              </div>
            ))}
          </dl>
          {health.alerts.length === 0 ? (
            <p className="obs-hint">No threshold alerts have been recorded for this run.</p>
          ) : (
            <p className="obs-hint">
              {`Alert history: ${health.alerts.map((a) => `${a.metric} (${a.severity} × ${a.count})`).join(', ')}.`}
            </p>
          )}
        </div>
      )}
    </ObservabilityQueryState>
  )
}
