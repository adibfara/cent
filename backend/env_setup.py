"""Configure local cache and temp directories before heavy ML imports.

This ensures HuggingFace, PyTorch, pip, and Python tempfile never write to C:.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

CACHE_DIR = BACKEND_DIR / ".cache"
HF_HOME_DIR = CACHE_DIR / "hf"
HF_HUB_CACHE_DIR = HF_HOME_DIR / "hub"
HF_TRANSFORMERS_CACHE_DIR = HF_HOME_DIR / "transformers"
TORCH_HOME_DIR = CACHE_DIR / "torch"
PIP_CACHE_DIR = CACHE_DIR / "pip"
REF_CACHE_DIR = CACHE_DIR / "references"
TMP_DIR = BACKEND_DIR / ".tmp"


def _is_c_drive_path(value: str | None) -> bool:
    if not value:
        return False
    normalized = value.strip().lower().replace("/", "\\")
    return normalized.startswith("c:\\") or normalized == "c:"


def _set_env_path(key: str, target: Path) -> None:
    target_str = str(target)
    current = os.environ.get(key)
    if not current or _is_c_drive_path(current):
        os.environ[key] = target_str


def configure_local_env() -> None:
    """Create local cache/temp directories and point env vars to them."""
    for directory in (
        HF_HOME_DIR,
        HF_HUB_CACHE_DIR,
        HF_TRANSFORMERS_CACHE_DIR,
        TORCH_HOME_DIR,
        PIP_CACHE_DIR,
        REF_CACHE_DIR,
        TMP_DIR,
    ):
        directory.mkdir(parents=True, exist_ok=True)

    _set_env_path("HF_HOME", HF_HOME_DIR)
    _set_env_path("HUGGINGFACE_HUB_CACHE", HF_HUB_CACHE_DIR)
    _set_env_path("TRANSFORMERS_CACHE", HF_TRANSFORMERS_CACHE_DIR)
    _set_env_path("TORCH_HOME", TORCH_HOME_DIR)
    _set_env_path("PIP_CACHE_DIR", PIP_CACHE_DIR)
    _set_env_path("TMP", TMP_DIR)
    _set_env_path("TEMP", TMP_DIR)
    _set_env_path("TMPDIR", TMP_DIR)

    tempfile.tempdir = str(TMP_DIR)


configure_local_env()
