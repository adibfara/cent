"""Configuration loader and typed accessor for the pronunciation scoring backend."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, Optional

from backend.env_setup import BACKEND_DIR, REPO_ROOT

DEFAULT_CONFIG_PATH = BACKEND_DIR / "config.json"


class AppConfig:
    """Typed wrapper around ``backend/config.json``."""

    def __init__(self, raw: Dict[str, Any], repo_root: Path = REPO_ROOT) -> None:
        self._raw = raw
        self.repo_root = repo_root

    @property
    def raw(self) -> Dict[str, Any]:
        return self._raw

    @property
    def server(self) -> Dict[str, Any]:
        return self._raw["server"]

    @property
    def model(self) -> Dict[str, Any]:
        return self._raw["model"]

    @property
    def audio(self) -> Dict[str, Any]:
        return self._raw["audio"]

    @property
    def weights(self) -> Dict[str, Any]:
        return self._raw["weights"]

    @property
    def feature_weights(self) -> Dict[str, Any]:
        return self._raw["featureWeights"]

    @property
    def gop(self) -> Dict[str, Any]:
        return self._raw["gop"]

    @property
    def feature_thresholds(self) -> Dict[str, Any]:
        return self._raw["featureThresholds"]

    @property
    def prosody(self) -> Dict[str, Any]:
        return self._raw["prosody"]

    @property
    def completeness(self) -> Dict[str, Any]:
        return self._raw["completeness"]

    @property
    def paths(self) -> Dict[str, Any]:
        return self._raw["paths"]

    def resolve_path(self, key: str) -> Path:
        """Resolve a relative path entry from ``config["paths"]`` against ``repo_root``."""
        raw_path = Path(self.paths[key])
        if raw_path.is_absolute():
            return raw_path
        return (self.repo_root / raw_path).resolve()

    @property
    def mp3_dir(self) -> Path:
        return self.resolve_path("mp3Dir")

    @property
    def en_uk_dict(self) -> Path:
        return self.resolve_path("enUkDict")

    @property
    def custom_ipa_dict(self) -> Path:
        return self.resolve_path("customIpaDict")

    @property
    def ref_cache_dir(self) -> Path:
        return self.resolve_path("refCacheDir")

    def get(self, key: str, default: Any = None) -> Any:
        return self._raw.get(key, default)

    def __getitem__(self, key: str) -> Any:
        return self._raw[key]


_CACHED_CONFIG: Optional[AppConfig] = None


def load_config(path: Optional[Path | str] = None) -> AppConfig:
    """Load configuration from JSON file."""
    config_path = Path(path) if path is not None else DEFAULT_CONFIG_PATH
    with config_path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    return AppConfig(data)


def get_config() -> AppConfig:
    """Return the cached singleton ``AppConfig`` instance."""
    global _CACHED_CONFIG
    if _CACHED_CONFIG is None:
        _CACHED_CONFIG = load_config()
    return _CACHED_CONFIG
