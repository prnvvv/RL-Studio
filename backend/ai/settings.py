"""Environment-driven AI configuration for the Groq Model API. Secrets are never exposed via ``public()``.

One shared credential (``GROQ_API_KEY``) serves every Groq-hosted model. Every model identifier, feature flag and
reliability setting below is read from the environment and consumed by ``registry.build_registry``.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field

DEFAULT_BASE_URL = "https://api.groq.com/openai/v1"
DEFAULT_MODEL = "openai/gpt-oss-120b"


def _bool(value: str | None, default: bool) -> bool:
    if value is None or not value.strip():
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(value: str | None, default: int) -> int:
    try:
        return int(value) if value and value.strip() else default
    except ValueError:
        return default


def _float(value: str | None, default: float) -> float:
    try:
        return float(value) if value and value.strip() else default
    except ValueError:
        return default


def _str(env: Mapping[str, str], name: str, default: str = "") -> str:
    return (env.get(name) or default).strip()


_PLACEHOLDER_PREFIXES = ("REPLACE_WITH", "YOUR_", "<", "CHANGE_ME")


def _secret(env: Mapping[str, str], name: str) -> str:
    """A credential value; unfilled template placeholders count as 'not configured'."""
    value = _str(env, name)
    return "" if value.upper().startswith(_PLACEHOLDER_PREFIXES) else value


@dataclass(frozen=True)
class AISettings:
    base_url: str
    default_model: str
    intent_model: str
    requirements_model: str
    general_model: str
    root_cause_model: str
    investigation_model: str
    recovery_planning_model: str
    vision_model: str
    segmentation_model: str
    enable_vision: bool
    enable_voice: bool
    enable_segmentation: bool
    enable_wonder: bool
    timeout_seconds: float
    max_retries: int
    retry_backoff_seconds: float
    enable_fallback: bool
    log_prompts: bool
    log_responses: bool
    max_audio_bytes: int
    max_image_bytes: int
    #: the one shared Groq credential. Never exposed (repr/public()).
    api_key: str = field(default="", repr=False)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> AISettings:
        if env is None:
            # populate os.environ from the gitignored backend/.env or root .env (real env vars win)
            from pathlib import Path

            from dotenv import load_dotenv

            root = Path(__file__).resolve().parents[2]
            for candidate in (root / "backend" / ".env", root / ".env"):
                load_dotenv(candidate, override=False)
        e = os.environ if env is None else env
        default_model = _str(e, "GROQ_DEFAULT_MODEL", DEFAULT_MODEL)

        def model(name: str, default: str) -> str:
            return _str(e, name, default)

        spark = default_model
        return cls(
            api_key=_secret(e, "GROQ_API_KEY"),
            base_url=_str(e, "GROQ_API_BASE_URL", DEFAULT_BASE_URL).rstrip("/"),
            default_model=default_model,
            intent_model=model("GROQ_INTENT_MODEL", spark),
            requirements_model=model("GROQ_REQUIREMENTS_MODEL", spark),
            general_model=model("GROQ_GENERAL_MODEL", spark),
            root_cause_model=model("GROQ_ROOT_CAUSE_MODEL", spark),
            investigation_model=model("GROQ_INVESTIGATION_MODEL", spark),
            recovery_planning_model=model("GROQ_RECOVERY_PLANNING_MODEL", spark),
            vision_model=model("GROQ_VISION_MODEL", spark),
            segmentation_model=model("GROQ_SEGMENTATION_MODEL", spark),
            enable_vision=_bool(e.get("GROQ_VISION_ENABLED"), True),
            enable_voice=False,
            enable_segmentation=_bool(e.get("GROQ_SEGMENTATION_ENABLED"), True),
            enable_wonder=_bool(e.get("GROQ_WONDER_ENABLED"), False),
            timeout_seconds=max(1.0, _float(e.get("GROQ_API_TIMEOUT_SECONDS"), 90.0)),
            max_retries=max(0, _int(e.get("GROQ_API_MAX_RETRIES"), 2)),
            retry_backoff_seconds=max(0.0, _float(e.get("GROQ_API_RETRY_BACKOFF_SECONDS"), 1.0)),
            enable_fallback=_bool(e.get("GROQ_ENABLE_FALLBACK"), True),
            log_prompts=_bool(e.get("GROQ_LOG_PROMPTS"), False),
            log_responses=_bool(e.get("GROQ_LOG_RESPONSES"), False),
            max_audio_bytes=_int(e.get("GROQ_MAX_AUDIO_BYTES"), 10 * 1024 * 1024),
            max_image_bytes=_int(e.get("GROQ_MAX_IMAGE_BYTES"), 8 * 1024 * 1024),
        )

    def public(self) -> dict[str, object]:
        """Configuration safe to return from an API: booleans instead of secrets."""
        return {
            "provider": "groq",
            "base_url": self.base_url,
            "api_key_configured": bool(self.api_key),
            "api_key_variable": "GROQ_API_KEY",
            "fallback_enabled": self.enable_fallback,
            "vision_enabled": self.enable_vision,
            "voice_enabled": self.enable_voice,
            "segmentation_enabled": self.enable_segmentation,
        }
