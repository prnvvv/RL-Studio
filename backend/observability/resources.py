"""Low-overhead, process-local resource sampling with honest unavailability.

CPU and RAM describe the RL Studio process. GPU figures are opt-in via
``RL_STUDIO_GPU_SAMPLER=auto`` because ``nvidia-smi`` can block for seconds on
some drivers; absent or disabled hardware is reported as unavailable, never as
zero percent.
"""

from __future__ import annotations

import ctypes
import json
import os
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

_GPU_TIMEOUT_S = 0.6
_cpu_lock = threading.Lock()
_cpu_previous: tuple[float, float] | None = None


@dataclass(frozen=True)
class ResourceSnapshot:
    cpu_percent: float
    memory_percent: float
    memory_used_bytes: int
    memory_total_bytes: int
    gpu_available: bool
    gpu_count: int = 0
    gpu_utilization_percent: float | None = None
    gpu_memory_percent: float | None = None
    source: str = "process"
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_row(self) -> dict[str, Any]:
        return {
            "cpu_percent": self.cpu_percent,
            "memory_percent": self.memory_percent,
            "memory_used_bytes": self.memory_used_bytes,
            "memory_total_bytes": self.memory_total_bytes,
            "gpu_available": int(self.gpu_available),
            "gpu_count": self.gpu_count,
            "gpu_utilization_percent": self.gpu_utilization_percent,
            "gpu_memory_percent": self.gpu_memory_percent,
            "source": self.source,
            "metadata_json": json.dumps(self.metadata, sort_keys=True),
        }


def _cpu_percent() -> float:
    """Process CPU utilisation since the previous sample (0.0 on the first call)."""
    global _cpu_previous
    now_monotonic = time.monotonic()
    now_cpu = time.process_time()
    previous = _cpu_previous
    _cpu_previous = (now_monotonic, now_cpu)
    if previous is None:
        return 0.0
    elapsed = now_monotonic - previous[0]
    if elapsed <= 0:
        return 0.0
    cores = max(1, os.cpu_count() or 1)
    return max(0.0, min(100.0, ((now_cpu - previous[1]) / elapsed) * 100.0 / cores))


def _linux_memory() -> tuple[int, int] | None:
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        statm = Path("/proc/self/statm").read_text(encoding="ascii").split()
        used = int(statm[1]) * page_size
        total = int(pages) * page_size
        return used, total
    except (OSError, ValueError, IndexError, AttributeError):
        return None


class _MemoryCounters(ctypes.Structure):
    _fields_ = [
        ("cb", ctypes.c_ulong),
        ("PageFaultCount", ctypes.c_ulong),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
    ]


class _MemoryStatus(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


def _windows_memory() -> tuple[int, int] | None:
    if os.name != "nt":
        return None
    try:
        import ctypes.wintypes

        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        psapi = ctypes.windll.psapi  # type: ignore[attr-defined]
        counters = _MemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        handle = kernel32.GetCurrentProcess()
        if not psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            return None
        status = _MemoryStatus()
        status.dwLength = ctypes.sizeof(status)
        if not kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return None
        return int(counters.WorkingSetSize), int(status.ullTotalPhys)
    except (AttributeError, OSError, ValueError):
        return None


def _memory() -> tuple[int, int, str]:
    sampled = _linux_memory()
    if sampled is not None:
        return sampled[0], sampled[1], "proc+sysconf"
    sampled = _windows_memory()
    if sampled is not None:
        return sampled[0], sampled[1], "windows-api"
    try:
        import resource

        used = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        if os.name == "nt":  # ru_maxrss is bytes on macOS, KiB elsewhere
            used *= 1024
        total = 0
        try:
            total = int(os.sysconf("SC_PHYS_PAGES")) * int(os.sysconf("SC_PAGE_SIZE"))
        except (ValueError, OSError, AttributeError):
            pass
        return used, max(total, used), "rusage-peak"
    except (ImportError, ValueError, OSError):
        return 0, 0, "unavailable"


def _gpu() -> tuple[bool, int, float | None, float | None, dict[str, Any]]:
    if os.getenv("RL_STUDIO_GPU_SAMPLER", "off").strip().lower() in {"off", "disabled", "none"}:
        return False, 0, None, None, {"reason": "disabled_by_configuration"}
    executable = shutil.which("nvidia-smi")
    if executable is None:
        return False, 0, None, None, {"reason": "nvidia_smi_not_installed"}
    try:
        completed = subprocess.run(
            [
                executable,
                "--query-gpu=utilization.gpu,memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=_GPU_TIMEOUT_S,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return False, 0, None, None, {"reason": type(exc).__name__}
    if completed.returncode != 0 or not completed.stdout.strip():
        return False, 0, None, None, {"reason": "nvidia_smi_no_data"}
    rows: list[tuple[float, float, float]] = []
    for line in completed.stdout.strip().splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) != 3:
            continue
        try:
            rows.append((float(parts[0]), float(parts[1]), float(parts[2])))
        except ValueError:
            continue
    if not rows:
        return False, 0, None, None, {"reason": "nvidia_smi_unparseable"}
    utilization = max(0.0, min(100.0, sum(row[0] for row in rows) / len(rows)))
    used = sum(row[1] for row in rows)
    total = sum(row[2] for row in rows)
    memory_percent = max(0.0, min(100.0, (used / total) * 100.0)) if total > 0 else None
    return True, len(rows), utilization, memory_percent, {"source": "nvidia-smi"}


def sample_resources() -> ResourceSnapshot:
    """Take one bounded sample. Safe to call from a training thread."""
    with _cpu_lock:
        cpu = _cpu_percent()
    used, total, memory_source = _memory()
    memory_percent = max(0.0, min(100.0, (used / total) * 100.0)) if total > 0 else 0.0
    gpu_available, gpu_count, gpu_util, gpu_memory, gpu_meta = _gpu()
    metadata: dict[str, Any] = {
        "memory_source": memory_source,
        "memory_available": total > 0,
        "cpu_basis": "process",
        **gpu_meta,
    }
    if not gpu_available:
        metadata["gpu_available"] = False
    return ResourceSnapshot(
        cpu_percent=round(cpu, 2),
        memory_percent=round(memory_percent, 2),
        memory_used_bytes=used,
        memory_total_bytes=total,
        gpu_available=gpu_available,
        gpu_count=gpu_count,
        gpu_utilization_percent=None if gpu_util is None else round(gpu_util, 2),
        gpu_memory_percent=None if gpu_memory is None else round(gpu_memory, 2),
        source=f"process+{memory_source}" + ("+nvidia-smi" if gpu_available else ""),
        metadata=metadata,
    )
