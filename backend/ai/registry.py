"""Task-specific model registry for the Groq Model API.

Each task maps to exactly one Groq-hosted model; only that model is invoked for the task. Every model id comes from
configuration (``AISettings``); none is hardcoded in business modules. A fallback exists only for certain reasoning
tasks, must be modality-compatible, and is always reported when used. There is no other provider and local inference is
never an option.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from enum import Enum

from .settings import AISettings


class Provider(str, Enum):
    GROQ = "groq"


class Modality(str, Enum):
    TEXT = "text"
    VISION = "vision"
    AUDIO = "audio"
    SEGMENTATION = "segmentation"


class Task(str, Enum):
    INTENT = "intent_interpretation"
    REQUIREMENTS = "requirement_extraction"
    GENERAL = "general_assistance"
    ROOT_CAUSE = "root_cause_investigation"
    INVESTIGATION = "investigation_assistance"
    RECOVERY_PLANNING = "recovery_planning"
    VISION = "visual_investigation"
    SEGMENTATION = "visual_segmentation"
    TRANSCRIPTION = "voice_transcription"


#: the capability each Groq model family supports; a task is rejected when its model's family cannot serve its modality
MODEL_FAMILIES: dict[str, frozenset[Modality]] = {
    "llama": frozenset({Modality.TEXT, Modality.VISION}),
    "llama-3.1-70b-versatile": frozenset({Modality.TEXT, Modality.VISION}),
    "llama-3.3-70b-versatile": frozenset({Modality.TEXT, Modality.VISION}),
    "gpt-oss": frozenset({Modality.TEXT}),
    "qwen": frozenset({Modality.TEXT}),
    "allam": frozenset({Modality.TEXT}),
    "mixtral": frozenset({Modality.TEXT}),
    "sam": frozenset({Modality.SEGMENTATION}),
}


@dataclass(frozen=True)
class TaskSpec:
    task: Task
    provider: Provider
    model: str
    modality: Modality
    timeout_seconds: float
    max_retries: int
    enabled: bool
    disabled_reason: str = ""
    max_tokens: int | None = None
    #: task whose spec serves as fallback (must share modality and be enabled)
    fallback: Task | None = None
    output_schema: str = ""
    #: whether the model is a preview offering whose account access must be verified
    preview: bool = False


def model_family(model: str) -> str:
    """Map a model id to its family (e.g. 'openai/gpt-oss-120b' -> 'gpt-oss')."""
    name = (model or "").lower().strip().split("/")[-1]
    parts = name.split("-")
    while parts and parts[-1][:1].isdigit():
        parts.pop()
    family = "-".join(parts)
    return "gpt-oss" if family.startswith("gpt-oss") else family


def supports(model: str, modality: Modality) -> bool:
    # direct match first (e.g. full model id mapped)
    lowered = model.lower().strip()
    if lowered in MODEL_FAMILIES:
        return modality in MODEL_FAMILIES[lowered]
    return modality in MODEL_FAMILIES.get(model_family(model), frozenset())


def _is_groq_model(model: str) -> bool:
    """Check if a model name appears to be a Groq-hosted chat model."""
    family = model_family(model)
    return family in MODEL_FAMILIES and Modality.TEXT in MODEL_FAMILIES[family]


def _is_muse_model(model: str) -> bool:
    """Legacy helper kept for compatibility; no Muse models are configured."""
    return False


def _is_sam_model(model: str) -> bool:
    """Check if a model name is a SAM segmentation model."""
    return model_family(model) == "sam"


def _is_muse_wonder(model: str) -> bool:
    """Legacy helper kept for compatibility; no Wonder models are configured."""
    return False


def build_registry(s: AISettings) -> dict[Task, TaskSpec]:
    common = {"timeout_seconds": s.timeout_seconds, "max_retries": s.max_retries}
    groq = Provider.GROQ

    def capability(model: str, modality: Modality, flag: bool, flag_reason: str) -> tuple[bool, str]:
        if not flag:
            return False, flag_reason
        if not model:
            return False, "model id not configured"
        if not supports(model, modality):
            return False, f"model {model!r} does not support {modality.value} input/output"
        return True, ""

    def text(task: Task, model: str, schema: str, fallback: Task | None = None) -> TaskSpec:
        ok, reason = capability(model, Modality.TEXT, True, "")
        return TaskSpec(
            task, groq, model, Modality.TEXT, enabled=ok, disabled_reason=reason, max_tokens=8192,
            fallback=fallback if s.enable_fallback else None, output_schema=schema, preview=False, **common,
        )

    # Llama: the model for interpretation, extraction and general assistance.
    intent = text(Task.INTENT, s.intent_model, "IntentInterpretation")
    reqs = text(Task.REQUIREMENTS, s.requirements_model, "RequirementSet")
    general = text(Task.GENERAL, s.general_model, "")
    # Investigation/recovery use the same Llama model (no separate preview model).
    invest = text(Task.INVESTIGATION, s.investigation_model, "InvestigationNotes", Task.INTENT)
    root = text(Task.ROOT_CAUSE, s.root_cause_model, "RootCauseAnalysis", Task.INTENT)
    recovery = text(Task.RECOVERY_PLANNING, s.recovery_planning_model, "RecoveryPlan", Task.INTENT)

    # Voice transcription is disabled (no Whisper/ASR model configured; Llama-only deployment).
    voice = TaskSpec(
        Task.TRANSCRIPTION, groq, s.default_model, Modality.AUDIO, enabled=False,
        disabled_reason="voice transcription disabled (no audio model configured)", output_schema="Transcription", **common,
    )

    ok, reason = capability(s.vision_model, Modality.VISION, s.enable_vision, "visual investigation disabled (GROQ_VISION_ENABLED)")
    vision = TaskSpec(Task.VISION, groq, s.vision_model, Modality.VISION, enabled=ok, disabled_reason=reason,
                      max_tokens=2048, output_schema="VisualObservations", **common)

    ok, reason = capability(s.segmentation_model, Modality.SEGMENTATION, s.enable_segmentation,
                            "segmentation disabled (GROQ_SEGMENTATION_ENABLED)")
    segmentation = TaskSpec(Task.SEGMENTATION, groq, s.segmentation_model, Modality.SEGMENTATION, enabled=ok,
                            disabled_reason=reason, output_schema="SegmentationMasks", **common)

    specs = {t.task: t for t in (intent, reqs, general, invest, root, recovery, vision, segmentation, voice)}
    return {k: _check_fallback(v, specs) for k, v in specs.items()}


def _check_fallback(spec: TaskSpec, specs: dict[Task, TaskSpec]) -> TaskSpec:
    """Drop a fallback that is disabled, unknown, or of a different modality."""
    if spec.fallback is None:
        return spec
    fb = specs.get(spec.fallback)
    if fb is None or not fb.enabled or fb.modality != spec.modality or fb.model == spec.model:
        return replace(spec, fallback=None)
    return spec
