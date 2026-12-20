"""Forward-only SQLite migrations.

Migrations are immutable once applied.  To change a deployed schema, append a
new migration rather than editing an existing one.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass

from .utils import utc_now_iso


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    statements: tuple[str, ...]


MIGRATION_1_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY,
        project_id TEXT,
        experiment_id TEXT,
        environment_id TEXT,
        environment_version TEXT,
        agent_config_fingerprint TEXT,
        status TEXT NOT NULL DEFAULT 'created',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS artifacts (
        artifact_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        artifact_type TEXT NOT NULL,
        artifact_path TEXT NOT NULL,
        artifact_hash TEXT,
        artifact_version TEXT,
        artifact_status TEXT NOT NULL,
        artifact_created_at TEXT NOT NULL,
        parent_artifact_id TEXT,
        checkpoint_id TEXT,
        checkpoint_path TEXT,
        policy_version TEXT,
        trajectory_id TEXT,
        experience_id TEXT,
        policy_update_id TEXT,
        environment_id TEXT,
        environment_version TEXT,
        agent_config_fingerprint TEXT,
        episode_id TEXT,
        timestep INTEGER,
        update_index INTEGER,
        included_state_components_json TEXT NOT NULL DEFAULT '[]',
        integrity_status TEXT NOT NULL,
        metadata_schema_version TEXT NOT NULL DEFAULT '1.0',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id)",
    "CREATE INDEX IF NOT EXISTS idx_artifacts_type ON artifacts(artifact_type)",
    "CREATE INDEX IF NOT EXISTS idx_artifacts_parent ON artifacts(parent_artifact_id)",
    "CREATE INDEX IF NOT EXISTS idx_artifacts_checkpoint ON artifacts(checkpoint_id)",
    "CREATE INDEX IF NOT EXISTS idx_artifacts_trajectory ON artifacts(trajectory_id)",
    "CREATE INDEX IF NOT EXISTS idx_artifacts_update ON artifacts(policy_update_id)",
    """
    CREATE TABLE IF NOT EXISTS artifact_links (
        link_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        from_artifact_id TEXT NOT NULL,
        to_artifact_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(from_artifact_id, to_artifact_id, relation)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_artifact_links_run ON artifact_links(run_id)",
    """
    CREATE TABLE IF NOT EXISTS incidents (
        incident_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        verification_id TEXT,
        environment_id TEXT,
        environment_version TEXT,
        requirement_id TEXT,
        status TEXT NOT NULL,
        severity TEXT,
        detection_method TEXT,
        summary TEXT,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_incidents_run ON incidents(run_id)",
    """
    CREATE TABLE IF NOT EXISTS incident_faults (
        incident_id TEXT PRIMARY KEY,
        source_environment_version TEXT,
        corruption_start_timestep INTEGER,
        corruption_end_timestep INTEGER,
        fault_type TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS provenance_records (
        provenance_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL UNIQUE,
        provenance_status TEXT NOT NULL,
        lineage_completeness TEXT NOT NULL,
        source_environment_version TEXT,
        artifact_count INTEGER NOT NULL DEFAULT 0,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS impact_analyses (
        impact_id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        impact_status TEXT NOT NULL,
        impact_score REAL,
        source_environment_version TEXT,
        corruption_start_timestep INTEGER,
        corruption_end_timestep INTEGER,
        affected_artifact_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_trajectory_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_policy_update_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_checkpoint_ids_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        errors_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        completed_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_impact_incident ON impact_analyses(incident_id, created_at)",
    """
    CREATE TABLE IF NOT EXISTS recovery_assessments (
        recovery_assessment_id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        recovery_eligibility TEXT NOT NULL,
        recovery_strategy TEXT NOT NULL,
        recovery_reason TEXT,
        source_checkpoint_id TEXT,
        target_environment_version TEXT,
        target_agent_config_fingerprint TEXT,
        compatibility_json TEXT NOT NULL DEFAULT '[]',
        lineage_gaps_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        errors_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_assessment_incident ON recovery_assessments(incident_id)",
    """
    CREATE TABLE IF NOT EXISTS recoveries (
        recovery_id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        assessment_id TEXT,
        recovery_status TEXT NOT NULL,
        recovery_strategy TEXT NOT NULL,
        recovery_reason TEXT,
        source_checkpoint_id TEXT,
        recovery_artifact_id TEXT,
        recovered_checkpoint_id TEXT,
        target_environment_version TEXT,
        target_agent_config_fingerprint TEXT,
        recovery_started_at TEXT,
        recovery_completed_at TEXT,
        proposed_actions_json TEXT NOT NULL DEFAULT '[]',
        executed_actions_json TEXT NOT NULL DEFAULT '[]',
        preflight_json TEXT NOT NULL DEFAULT '{}',
        failure_reason TEXT,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        errors_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_recoveries_incident ON recoveries(incident_id)",
    """
    CREATE TABLE IF NOT EXISTS evaluations (
        evaluation_id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        recovery_id TEXT,
        baseline_run_id TEXT,
        recovered_run_id TEXT,
        evaluation_status TEXT NOT NULL,
        evaluation_environment_version TEXT,
        baseline_mean_reward REAL,
        recovered_mean_reward REAL,
        baseline_success_rate REAL,
        recovered_success_rate REAL,
        baseline_episode_length REAL,
        recovered_episode_length REAL,
        reward_improvement REAL,
        success_rate_improvement REAL,
        evaluation_metrics_json TEXT NOT NULL DEFAULT '{}',
        comparison_results_json TEXT NOT NULL DEFAULT '{}',
        acceptance_criteria_json TEXT NOT NULL DEFAULT '{}',
        recovery_verification_status TEXT NOT NULL,
        recovery_verified INTEGER NOT NULL DEFAULT 0,
        episode_count INTEGER,
        seeds_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        errors_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        completed_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_evaluations_incident ON evaluations(incident_id)",
    """
    CREATE TABLE IF NOT EXISTS audit_events (
        audit_id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        actor TEXT,
        correlation_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_events(entity_type, entity_id)",
    """
    CREATE TABLE IF NOT EXISTS operation_locks (
        lock_key TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
    )
    """,
    """
    CREATE TRIGGER IF NOT EXISTS audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
    END
    """,
)


#: Phase 3 (Person 3): intent interpretation, requirement lifecycle, persisted verifications and the
#: verification -> incident association. Additive only; no Person 4 table is altered. Incidents are
#: still written through ``ProvenanceService.register_incident`` - ``verification_incident_links`` only
#: records which incident a verification produced (and the handoff outcome).
MIGRATION_2_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS verification_intents (
        intent_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        environment_id TEXT,
        environment_version TEXT,
        original_text TEXT NOT NULL,
        context_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        status_reason TEXT,
        interpretation_json TEXT NOT NULL DEFAULT '{}',
        ai_json TEXT NOT NULL DEFAULT '{}',
        source_refs_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_vintents_run ON verification_intents(run_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_vintents_key ON verification_intents(idempotency_key)",
    """
    CREATE TABLE IF NOT EXISTS verification_requirements (
        requirement_id TEXT PRIMARY KEY,
        intent_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        environment_id TEXT,
        environment_version TEXT,
        category TEXT NOT NULL,
        source_statement TEXT NOT NULL,
        description TEXT NOT NULL,
        criterion TEXT,
        comparison_operator TEXT,
        expected_value_json TEXT,
        tolerance REAL,
        evidence_required_json TEXT NOT NULL DEFAULT '[]',
        lifecycle_status TEXT NOT NULL,
        validation_status TEXT NOT NULL,
        validation_json TEXT NOT NULL DEFAULT '{}',
        requirement_json TEXT NOT NULL,
        last_verification_id TEXT,
        last_result_status TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        confirmed_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_vreq_intent ON verification_requirements(intent_id)",
    "CREATE INDEX IF NOT EXISTS idx_vreq_run ON verification_requirements(run_id, created_at)",
    """
    CREATE TABLE IF NOT EXISTS verifications (
        verification_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        intent_id TEXT,
        environment_id TEXT,
        environment_version TEXT,
        overall_status TEXT NOT NULL,
        contract_status TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        requirement_ids_json TEXT NOT NULL DEFAULT '[]',
        traceability_json TEXT NOT NULL DEFAULT '{}',
        output_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_verifications_run ON verifications(run_id, created_at)",
    """
    CREATE TABLE IF NOT EXISTS verification_results (
        verification_id TEXT NOT NULL,
        requirement_id TEXT NOT NULL,
        status TEXT NOT NULL,
        contract_status TEXT,
        expected_json TEXT,
        actual_json TEXT,
        tolerance REAL,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        is_mandatory INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        PRIMARY KEY (verification_id, requirement_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS verification_incident_links (
        verification_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        incident_id TEXT,
        handoff_status TEXT NOT NULL,
        failed_requirement_ids_json TEXT NOT NULL DEFAULT '[]',
        error_code TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_vlinks_incident ON verification_incident_links(incident_id)",
)


#: Project management. Additive only: ``runs.project_id`` (migration 1) is the run -> project association,
#: and every project requirement/intent is a normal Phase 3 record in ``verification_intents`` /
#: ``verification_requirements`` scoped to the pseudo-run ``project:<project_id>``; the tables below only add
#: the project-level metadata, revision history and the project <-> run verification association.
#: Deleting a project is a soft delete (``status = 'deleted'``): no run, evidence, incident or verification
#: record is ever removed.
MIGRATION_3_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        agent_json TEXT NOT NULL DEFAULT '{}',
        environment_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id)",
    """
    CREATE TABLE IF NOT EXISTS project_documents (
        document_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_reference TEXT NOT NULL,
        extraction_status TEXT NOT NULL,
        extraction_error TEXT,
        extracted_text TEXT,
        text_chars INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_pdocs_project ON project_documents(project_id, created_at)",
    """
    CREATE TABLE IF NOT EXISTS project_intent_links (
        intent_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        run_id TEXT,
        document_ids_json TEXT NOT NULL DEFAULT '[]',
        source_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_pintents_project ON project_intent_links(project_id, created_at)",
    """
    CREATE TABLE IF NOT EXISTS project_requirement_links (
        requirement_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        requirement_key TEXT NOT NULL,
        requirement_revision INTEGER NOT NULL,
        supersedes_requirement_id TEXT,
        stage TEXT NOT NULL,
        source_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_preqs_project ON project_requirement_links(project_id, requirement_key)",
    """
    CREATE TABLE IF NOT EXISTS project_run_bindings (
        requirement_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        run_requirement_id TEXT NOT NULL,
        intent_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (requirement_id, run_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS project_run_verifications (
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        verification_id TEXT NOT NULL,
        requirement_id TEXT NOT NULL,
        requirement_revision INTEGER NOT NULL,
        run_requirement_id TEXT NOT NULL,
        evaluation_status TEXT NOT NULL,
        stage TEXT NOT NULL,
        run_status TEXT,
        evidence_references_json TEXT NOT NULL DEFAULT '[]',
        evaluation_window_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        PRIMARY KEY (verification_id, requirement_id)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_prv_project_run ON project_run_verifications(project_id, run_id, created_at)",
)


#: Interim-incident policy. One additive table: the user's explicit "critical safety" flag per project requirement.
#: Only a failed requirement flagged here may raise an incident from an interim (still-training) verification.
MIGRATION_4_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS project_requirement_policies (
        requirement_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        critical_safety INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_preqpol_project ON project_requirement_policies(project_id)",
)


#: Advisory incident investigations (root-cause analysis and recovery recommendations). One additive, append-only
#: table; rows are never updated, so earlier model output and the evidence it was allowed to cite stay auditable.
MIGRATION_5_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS incident_investigations (
        investigation_id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        context_hash TEXT NOT NULL,
        based_on_investigation_id TEXT,
        evidence_index_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        ai_json TEXT NOT NULL DEFAULT '{}',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_incident_investigations_incident ON incident_investigations(incident_id, kind, created_at)",
)


#: Persistent, project-scoped training history. Additive only: project-level agents and environments (versioned, with
#: their earlier configurations kept), experiments, and the authoritative training-run catalog. Each catalog row keeps
#: the exact agent and environment configuration snapshot the run used, so later edits never rewrite history. A run
#: with a NULL project_id is a legacy run and is never assigned to a project implicitly.
MIGRATION_6_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS project_agents (
        agent_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        algorithm TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        config_fingerprint TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        revisions_json TEXT NOT NULL DEFAULT '[]',
        latest_run_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_project_agents_project ON project_agents(project_id, updated_at)",
    """
    CREATE TABLE IF NOT EXISTS project_environment_configs (
        environment_config_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        environment_kind TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        config_fingerprint TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        revisions_json TEXT NOT NULL DEFAULT '[]',
        latest_run_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_project_envcfg_project ON project_environment_configs(project_id, updated_at)",
    """
    CREATE TABLE IF NOT EXISTS project_experiments (
        experiment_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_project_experiments_project ON project_experiments(project_id, updated_at)",
    """
    CREATE TABLE IF NOT EXISTS training_runs (
        run_id TEXT PRIMARY KEY,
        project_id TEXT,
        experiment_id TEXT,
        agent_id TEXT,
        environment_config_id TEXT,
        agent_version INTEGER,
        environment_config_version INTEGER,
        session_id TEXT,
        name TEXT,
        algorithm TEXT,
        environment_name TEXT,
        seed INTEGER,
        agent_snapshot_json TEXT NOT NULL DEFAULT '{}',
        environment_snapshot_json TEXT NOT NULL DEFAULT '{}',
        training_snapshot_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        termination_reason TEXT,
        continues_run_id TEXT,
        started_at TEXT,
        finished_at TEXT,
        duration_seconds REAL,
        total_timesteps INTEGER,
        total_episodes INTEGER,
        final_metrics_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        last_progress_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_training_runs_project ON training_runs(project_id, started_at)",
    "CREATE INDEX IF NOT EXISTS idx_training_runs_agent ON training_runs(project_id, agent_id, started_at)",
    "CREATE INDEX IF NOT EXISTS idx_training_runs_env ON training_runs(project_id, environment_config_id)",
    "CREATE INDEX IF NOT EXISTS idx_training_runs_experiment ON training_runs(project_id, experiment_id)",
    "CREATE INDEX IF NOT EXISTS idx_training_runs_status ON training_runs(status)",
)


#: Run-level policy evaluations (Person 4 evaluation, extended). Additive only. ``evaluations`` (migration 1) stays the
#: incident/recovery acceptance record; this table records an evaluation of one *saved checkpoint* against its own
#: environment, with or without an incident. Rows are append-only: repeating an evaluation adds a new row.
MIGRATION_7_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS run_evaluations (
        run_evaluation_id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT NOT NULL,
        artifact_id TEXT NOT NULL,
        checkpoint_id TEXT,
        policy_fingerprint TEXT,
        agent_config_fingerprint TEXT,
        algorithm TEXT,
        environment_id TEXT,
        environment_version TEXT,
        environment_config_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        episode_count INTEGER NOT NULL DEFAULT 0,
        seeds_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        episodes_json TEXT NOT NULL DEFAULT '[]',
        baseline_json TEXT,
        acceptance_json TEXT,
        incident_id TEXT,
        recovery_id TEXT,
        purpose TEXT NOT NULL DEFAULT 'manual',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        errors_json TEXT NOT NULL DEFAULT '[]',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        completed_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_run_evaluations_run ON run_evaluations(run_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_run_evaluations_project ON run_evaluations(project_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_run_evaluations_incident ON run_evaluations(incident_id)",
)


MIGRATION_8_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS observability_logs (
        log_id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT,
        experiment_id TEXT,
        timestamp TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('DEBUG','INFO','WARNING','ERROR','CRITICAL')),
        component TEXT NOT NULL,
        event_type TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        stack_trace TEXT,
        correlation_id TEXT,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_run_time ON observability_logs(run_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_project_time ON observability_logs(project_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_severity ON observability_logs(severity, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_component ON observability_logs(component, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_event_type ON observability_logs(event_type, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_experiment ON observability_logs(experiment_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_obs_logs_correlation ON observability_logs(correlation_id)",
    """
    CREATE TABLE IF NOT EXISTS resource_samples (
        sample_id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        cpu_percent REAL NOT NULL,
        memory_percent REAL NOT NULL,
        memory_used_bytes INTEGER NOT NULL,
        memory_total_bytes INTEGER NOT NULL,
        gpu_available INTEGER NOT NULL DEFAULT 0,
        gpu_count INTEGER NOT NULL DEFAULT 0,
        gpu_utilization_percent REAL,
        gpu_memory_percent REAL,
        source TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_resource_samples_run_time ON resource_samples(run_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_resource_samples_project_time ON resource_samples(project_id, timestamp)",
    """
    CREATE TABLE IF NOT EXISTS alert_rules (
        rule_id TEXT PRIMARY KEY,
        project_id TEXT,
        name TEXT NOT NULL,
        metric TEXT NOT NULL,
        comparator TEXT NOT NULL CHECK (comparator IN ('below','above','drop_fraction','flat_range')),
        threshold REAL NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('INFO','WARNING','ERROR','CRITICAL')),
        window INTEGER NOT NULL DEFAULT 5,
        cooldown_seconds INTEGER NOT NULL DEFAULT 300,
        enabled INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_alert_rules_project ON alert_rules(project_id, metric)",
    """
    CREATE TABLE IF NOT EXISTS alerts (
        alert_id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT NOT NULL,
        experiment_id TEXT,
        rule_id TEXT NOT NULL,
        metric TEXT NOT NULL,
        severity TEXT NOT NULL,
        value REAL NOT NULL,
        threshold REAL NOT NULL,
        message TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        timestamp TEXT NOT NULL,
        correlation_id TEXT,
        dedupe_key TEXT NOT NULL UNIQUE,
        occurrences INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_alerts_run_time ON alerts(run_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_alerts_project_time ON alerts(project_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_alerts_severity ON alerts(severity, timestamp)",
    """
    CREATE TABLE IF NOT EXISTS diagnostic_reports (
        report_id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT NOT NULL,
        experiment_id TEXT,
        timestamp TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        causes_json TEXT NOT NULL DEFAULT '[]',
        impact TEXT NOT NULL DEFAULT '',
        correlation_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_diagnostic_reports_run_time ON diagnostic_reports(run_id, timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_diagnostic_reports_project_time ON diagnostic_reports(project_id, timestamp)",
)


MIGRATIONS: tuple[Migration, ...] = (
    Migration(version=1, name="initial_person4_schema", statements=MIGRATION_1_STATEMENTS),
    Migration(version=2, name="person3_verification_lifecycle", statements=MIGRATION_2_STATEMENTS),
    Migration(version=3, name="project_management", statements=MIGRATION_3_STATEMENTS),
    Migration(version=4, name="project_requirement_policies", statements=MIGRATION_4_STATEMENTS),
    Migration(version=5, name="incident_investigations", statements=MIGRATION_5_STATEMENTS),
    Migration(version=6, name="training_history", statements=MIGRATION_6_STATEMENTS),
    Migration(version=7, name="run_evaluations", statements=MIGRATION_7_STATEMENTS),
    Migration(version=8, name="observability_logs_alerts_diagnostics", statements=MIGRATION_8_STATEMENTS),
)


def _applied_versions(conn: sqlite3.Connection) -> set[int]:
    try:
        rows = conn.execute("SELECT version FROM schema_migrations").fetchall()
    except sqlite3.OperationalError:
        return set()
    return {int(row[0]) for row in rows}


def apply_migrations(conn: sqlite3.Connection, migrations: Iterable[Migration] = MIGRATIONS) -> list[int]:
    applied = _applied_versions(conn)
    newly_applied: list[int] = []
    for migration in sorted(migrations, key=lambda item: item.version):
        if migration.version in applied:
            continue
        for statement in migration.statements:
            conn.execute(statement)
        conn.execute(
            "INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)",
            (migration.version, migration.name, utc_now_iso()),
        )
        newly_applied.append(migration.version)
    return newly_applied
