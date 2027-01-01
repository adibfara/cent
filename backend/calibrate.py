"""End-to-end calibration CLI for the local Modern RP pronunciation scorer.

Run with:
    python -m backend.calibrate
"""

from __future__ import annotations

import backend.env_setup  # noqa: F401  # Must be imported first to set caches/temp off C:

import io
import json
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from backend.audio_io import slice_reference_audio
from backend.config import get_config
from backend.env_setup import REPO_ROOT
from backend.schemas import ClipInput, ScoreResponse

TRANSCRIPT_PATH = REPO_ROOT / "resources" / "transcripts" / "0m60QbT85Tc.json"
MP3_PATH = REPO_ROOT / "resources" / "transcripts" / "mp3s" / "0m60QbT85Tc.mp3"
SAMPLE_RATE = 16000


def _load_clip(data: dict[str, Any], video_id: str, clip_id: str) -> ClipInput:
    for raw in data.get("clips", []):
        if raw.get("id") == clip_id:
            return ClipInput(
                videoId=video_id,
                id=raw["id"],
                startSec=float(raw["startSec"]),
                endSec=float(raw["endSec"]),
                text=raw["text"],
                primaryFeat=raw.get("primaryFeat"),
                matches=raw.get("matches", {}),
                triggerWords=raw.get("triggerWords", []),
            )
    raise KeyError(f"Clip {clip_id!r} not found in {TRANSCRIPT_PATH}")


def _slice_to_wav_bytes(
    mp3_path: Path,
    start_sec: float,
    end_sec: float,
    pad_sec: float = 0.0,
    sample_rate: int = SAMPLE_RATE,
) -> bytes:
    with tempfile.NamedTemporaryFile(
        dir=tempfile.gettempdir(), suffix=".wav", delete=False
    ) as tmp:
        tmp_path = Path(tmp.name)
    try:
        slice_reference_audio(
            mp3_path=mp3_path,
            start_sec=start_sec,
            end_sec=end_sec,
            pad_sec=pad_sec,
            out_wav=tmp_path,
            sample_rate=sample_rate,
        )
        return tmp_path.read_bytes()
    finally:
        tmp_path.unlink(missing_ok=True)


def _generate_silence_wav_bytes(
    duration_sec: float = 2.5,
    noise_db: float = -80.0,
    sample_rate: int = SAMPLE_RATE,
) -> bytes:
    rng = np.random.default_rng(42)
    n_samples = int(duration_sec * sample_rate)
    amp = 10.0 ** (noise_db / 20.0)
    samples = rng.uniform(-amp, amp, size=n_samples).astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, samples, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def _print_row(
    label: str,
    resp: ScoreResponse,
    elapsed_ms: float,
    passed: bool,
    rule: str,
) -> None:
    s = resp.subscores
    gk = resp.gatekeeper
    cache_hit = bool(resp.debug.get("refCacheHit", False))
    status = "PASS" if passed else "FAIL"
    gk_str = f"cap={gk.capValue} ({gk.reason})" if gk.capped else "none"
    print(
        f"{label:<22} | {resp.overallScore:>5} | "
        f"{s.phonemeAccuracy:>5.1f} | {s.featureChecks:>5.1f} | "
        f"{s.prosodyRhythm:>5.1f} | {s.completeness:>5.1f} | "
        f"{elapsed_ms:>6.0f}ms | {str(cache_hit):<5} | "
        f"{status:<4} ({rule}) | gk={gk_str}"
    )


def main() -> int:
    if not TRANSCRIPT_PATH.is_file():
        print(f"ERROR: Transcript not found: {TRANSCRIPT_PATH}", file=sys.stderr)
        return 1
    if not MP3_PATH.is_file():
        print(f"ERROR: Reference MP3 not found: {MP3_PATH}", file=sys.stderr)
        return 1

    data = json.loads(TRANSCRIPT_PATH.read_text(encoding="utf-8"))
    video_id = str(data.get("videoId", "0m60QbT85Tc"))
    clip0 = _load_clip(data, video_id, "0m60QbT85Tc_162_169")
    clip1 = _load_clip(data, video_id, "0m60QbT85Tc_236_244")

    from backend.scorer import PronunciationScorer

    cfg = get_config()
    scorer = PronunciationScorer(cfg)

    print("Preparing calibration audio segments...")
    ref0_wav = _slice_to_wav_bytes(MP3_PATH, clip0.startSec, clip0.endSec, pad_sec=0.5)
    silence_wav = _generate_silence_wav_bytes(duration_sec=2.5, noise_db=-80.0)
    wrong_wav = _slice_to_wav_bytes(MP3_PATH, clip1.startSec, clip1.endSec, pad_sec=0.0)

    print()
    header = (
        f"{'Check':<22} | {'Score':>5} | {'Phon':>5} | {'Feat':>5} | "
        f"{'Pros':>5} | {'Comp':>5} | {'Time':>8} | {'Cache':<5} | "
        f"Status / Gatekeeper"
    )
    print(header)
    print("-" * len(header))

    failures: list[str] = []

    # 1. Reference vs Reference
    t0 = time.perf_counter()
    resp_ref = scorer.score(clip=clip0, audio_bytes=ref0_wav, filename="ref0.wav")
    ms_ref = (time.perf_counter() - t0) * 1000.0
    ok_ref = 95 <= resp_ref.overallScore <= 100
    _print_row("1. Ref vs Ref", resp_ref, ms_ref, ok_ref, "95..100")
    if not ok_ref:
        failures.append(f"Ref vs Ref score {resp_ref.overallScore} not in [95, 100]")

    # 2. Silence
    t0 = time.perf_counter()
    resp_sil = scorer.score(clip=clip0, audio_bytes=silence_wav, filename="silence.wav")
    ms_sil = (time.perf_counter() - t0) * 1000.0
    ok_sil = resp_sil.overallScore < 15
    _print_row("2. Silence", resp_sil, ms_sil, ok_sil, "< 15")
    if not ok_sil:
        failures.append(f"Silence score {resp_sil.overallScore} not < 15")

    # 3. Wrong Line
    t0 = time.perf_counter()
    resp_wrong = scorer.score(clip=clip0, audio_bytes=wrong_wav, filename="wrong.wav")
    ms_wrong = (time.perf_counter() - t0) * 1000.0
    ok_wrong = resp_wrong.overallScore < 15
    _print_row("3. Wrong Line", resp_wrong, ms_wrong, ok_wrong, "< 15")
    if not ok_wrong:
        failures.append(f"Wrong Line score {resp_wrong.overallScore} not < 15")

    # 4. Cache Hit check (re-run Ref vs Ref)
    t0 = time.perf_counter()
    resp_cache = scorer.score(clip=clip0, audio_bytes=ref0_wav, filename="ref0.wav")
    ms_cache = (time.perf_counter() - t0) * 1000.0
    ok_cache = bool(resp_cache.debug.get("refCacheHit", False)) and (
        95 <= resp_cache.overallScore <= 100
    )
    _print_row("4. Ref vs Ref (cached)", resp_cache, ms_cache, ok_cache, "cacheHit=True")
    if not ok_cache:
        failures.append(
            f"Cache check failed: refCacheHit={resp_cache.debug.get('refCacheHit')}, "
            f"score={resp_cache.overallScore}"
        )

    print()
    if failures:
        print("CALIBRATION FAILED:")
        for msg in failures:
            print(f"  - {msg}")
        return 1

    print("CALIBRATION PASSED: all checks within expected thresholds.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
