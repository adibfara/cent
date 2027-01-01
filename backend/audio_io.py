"""Audio I/O utilities for the local Modern RP pronunciation scoring backend."""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

import backend.env_setup  # noqa: F401  # Ensures temp/cache dirs are configured off C:


def _summarize_stderr(stderr: str, max_chars: int = 400) -> str:
    """Return a concise single-line summary of ffmpeg stderr output."""
    text = (stderr or "").strip()
    if not text:
        return "no stderr output"
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    summary = " | ".join(lines[-3:])
    if len(summary) > max_chars:
        summary = "..." + summary[-(max_chars - 3) :]
    return summary


def slice_reference_audio(
    mp3_path: Path,
    start_sec: float,
    end_sec: float,
    pad_sec: float,
    out_wav: Path,
    sample_rate: int = 16000,
) -> dict:
    """Slice a segment from a reference MP3 into a mono 16-bit PCM WAV.

    Args:
        mp3_path: Path to source reference audio file.
        start_sec: Segment start time in seconds.
        end_sec: Segment end time in seconds (must be > start_sec).
        pad_sec: Padding in seconds added before and after the segment.
        out_wav: Destination WAV path.
        sample_rate: Output sample rate in Hz (default 16000).

    Returns:
        Metadata dict with wav_path, actual_start_sec, actual_end_sec,
        pad_before_sec, pad_after_sec, and duration_sec.
    """
    mp3_path = Path(mp3_path)
    out_wav = Path(out_wav)

    if not mp3_path.exists():
        raise FileNotFoundError(f"Reference audio file not found: {mp3_path}")
    if end_sec <= start_sec:
        raise ValueError(
            f"Invalid slice range: end_sec ({end_sec}) must be greater than start_sec ({start_sec})"
        )
    if pad_sec < 0:
        raise ValueError(f"pad_sec must be non-negative, got {pad_sec}")

    actual_start = max(0.0, float(start_sec) - float(pad_sec))
    actual_end = float(end_sec) + float(pad_sec)
    duration = actual_end - actual_start

    out_wav.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        "ffmpeg",
        "-ss",
        f"{actual_start:.6f}",
        "-t",
        f"{duration:.6f}",
        "-i",
        str(mp3_path),
        "-acodec",
        "pcm_s16le",
        "-ar",
        str(sample_rate),
        "-ac",
        "1",
        "-y",
        str(out_wav),
    ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    except FileNotFoundError as exc:
        raise RuntimeError(
            "ffmpeg executable not found on PATH; please install ffmpeg."
        ) from exc

    if result.returncode != 0:
        raise ValueError(
            f"ffmpeg failed to slice reference audio ({result.returncode}): "
            f"{_summarize_stderr(result.stderr)}"
        )

    if not out_wav.exists() or out_wav.stat().st_size == 0:
        raise ValueError(f"ffmpeg produced an empty output WAV: {out_wav}")

    info = sf.info(str(out_wav))
    actual_wav_duration = float(info.duration)

    return {
        "wav_path": str(out_wav),
        "actual_start_sec": actual_start,
        "actual_end_sec": actual_end,
        "pad_before_sec": float(start_sec) - actual_start,
        "pad_after_sec": float(pad_sec),
        "duration_sec": actual_wav_duration,
    }


def transcode_user_audio(
    audio_bytes: bytes,
    filename: str,
    out_wav: Path,
    sample_rate: int = 16000,
) -> dict:
    """Transcode uploaded user audio bytes into a mono 16-bit PCM WAV.

    Args:
        audio_bytes: Raw uploaded audio bytes.
        filename: Original filename (used to preserve extension; defaults to .webm).
        out_wav: Destination WAV path.
        sample_rate: Output sample rate in Hz (default 16000).

    Returns:
        Metadata dict with wav_path, raw_duration_sec, and raw_rms.
    """
    if not audio_bytes:
        raise ValueError("Empty audio bytes provided.")

    out_wav = Path(out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    ext = Path(filename).suffix.lower() if filename else ""
    if not ext:
        ext = ".webm"

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=tempfile.gettempdir(),
            suffix=ext,
            delete=False,
        ) as tmp_file:
            tmp_file.write(audio_bytes)
            tmp_path = Path(tmp_file.name)

        cmd = [
            "ffmpeg",
            "-i",
            str(tmp_path),
            "-acodec",
            "pcm_s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-y",
            str(out_wav),
        ]

        try:
            result = subprocess.run(cmd, capture_output=True, text=True, check=False)
        except FileNotFoundError as exc:
            raise RuntimeError(
                "ffmpeg executable not found on PATH; please install ffmpeg."
            ) from exc

        if result.returncode != 0:
            raise ValueError(
                f"ffmpeg failed to transcode user audio ({result.returncode}): "
                f"{_summarize_stderr(result.stderr)}"
            )
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass

    if not out_wav.exists() or out_wav.stat().st_size == 0:
        raise ValueError(f"ffmpeg produced an empty output WAV: {out_wav}")

    samples, sr = load_wav_mono(out_wav, expected_sr=sample_rate)
    if samples.size == 0:
        raise ValueError(f"Transcoded audio contains zero samples: {out_wav}")

    raw_duration_sec = float(samples.size / sr)
    raw_rms = float(np.sqrt(np.mean(samples**2)))
    if not np.isfinite(raw_rms):
        raw_rms = 0.0

    return {
        "wav_path": str(out_wav),
        "raw_duration_sec": raw_duration_sec,
        "raw_rms": raw_rms,
    }


def load_wav_mono(
    wav_path: Path, expected_sr: int = 16000
) -> tuple[np.ndarray, int]:
    """Load a WAV file as a 1D float32 mono waveform in [-1.0, 1.0]."""
    wav_path = Path(wav_path)
    if not wav_path.exists():
        raise FileNotFoundError(f"WAV file not found: {wav_path}")

    data, sr = sf.read(str(wav_path), dtype="float32", always_2d=False)
    sr = int(sr)

    if expected_sr and sr != expected_sr:
        raise ValueError(
            f"Unexpected sample rate in {wav_path}: expected {expected_sr} Hz, got {sr} Hz"
        )

    samples = np.asarray(data, dtype=np.float32)
    if samples.ndim > 1:
        samples = samples.mean(axis=1, dtype=np.float32)
    elif samples.ndim == 0:
        samples = samples.reshape(1)

    samples = np.nan_to_num(samples, nan=0.0, posinf=0.0, neginf=0.0)
    samples = np.ascontiguousarray(samples, dtype=np.float32)
    return samples, sr


def trim_silence_vad(
    samples: np.ndarray,
    sample_rate: int = 16000,
    frame_ms: int = 20,
    hop_ms: int = 10,
    energy_db_below_peak: float = 28.0,
    min_rms: float = 0.008,
    pad_ms: int = 80,
) -> tuple[np.ndarray, dict]:
    """Trim leading and trailing silence using adaptive frame-wise RMS energy VAD."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=1, dtype=np.float32)
    arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    arr = np.ascontiguousarray(arr, dtype=np.float32)

    n_samples = int(arr.size)
    raw_duration_sec = float(n_samples / sample_rate) if sample_rate > 0 else 0.0

    if n_samples == 0 or sample_rate <= 0:
        return (
            np.zeros(0, dtype=np.float32),
            {
                "is_silent": True,
                "raw_duration_sec": raw_duration_sec,
                "trimmed_duration_sec": 0.0,
                "trim_start_sec": 0.0,
                "trim_end_sec": 0.0,
                "voiced_duration_sec": 0.0,
                "speech_ratio": 0.0,
                "overall_rms": 0.0,
                "peak_rms": 0.0,
            },
        )

    overall_rms = float(np.sqrt(np.mean(arr**2)))
    frame_len = max(1, int(sample_rate * frame_ms / 1000))
    hop_len = max(1, int(sample_rate * hop_ms / 1000))

    if n_samples < frame_len:
        frame_rms = np.array([overall_rms], dtype=np.float32)
    else:
        n_frames = 1 + (n_samples - frame_len) // hop_len
        frame_rms = np.empty(n_frames, dtype=np.float32)
        for i in range(n_frames):
            start = i * hop_len
            frame = arr[start : start + frame_len]
            frame_rms[i] = np.sqrt(np.mean(frame**2))

    peak_rms = float(np.max(frame_rms))
    thresh = max(float(min_rms), peak_rms * (10.0 ** (-float(energy_db_below_peak) / 20.0)))
    active = frame_rms >= thresh

    # Simple morphological smoothing: drop isolated 1-frame spikes when longer
    # voiced regions (>= 2 consecutive active frames) are present.
    if np.any(active) and active.size >= 3:
        smoothed = active.copy()
        has_longer_run = False
        for i in range(active.size - 1):
            if active[i] and active[i + 1]:
                has_longer_run = True
                break
        if has_longer_run:
            for i in range(active.size):
                if not active[i]:
                    continue
                left_active = active[i - 1] if i > 0 else False
                right_active = active[i + 1] if i < active.size - 1 else False
                if not left_active and not right_active:
                    smoothed[i] = False
            active = smoothed

    if not np.any(active):
        silent_len = min(n_samples, int(0.1 * sample_rate))
        trimmed = arr[:silent_len]
        trimmed_duration_sec = float(trimmed.size / sample_rate)
        return (
            trimmed,
            {
                "is_silent": True,
                "raw_duration_sec": raw_duration_sec,
                "trimmed_duration_sec": trimmed_duration_sec,
                "trim_start_sec": 0.0,
                "trim_end_sec": trimmed_duration_sec,
                "voiced_duration_sec": 0.0,
                "speech_ratio": 0.0,
                "overall_rms": overall_rms,
                "peak_rms": peak_rms,
            },
        )

    first_idx = int(np.argmax(active))
    last_idx = int(active.size - 1 - np.argmax(active[::-1]))

    first_active_sample = first_idx * hop_len
    last_active_sample = min(n_samples, last_idx * hop_len + frame_len)
    pad_samples = int(sample_rate * pad_ms / 1000)

    trim_start = max(0, first_active_sample - pad_samples)
    trim_end = min(n_samples, last_active_sample + pad_samples)
    trimmed = arr[trim_start:trim_end]

    trimmed_duration_sec = float(trimmed.size / sample_rate)
    voiced_duration_sec = float(min(raw_duration_sec, np.sum(active) * hop_len / sample_rate))
    speech_ratio = float(np.sum(active) / active.size)

    return (
        trimmed,
        {
            "is_silent": False,
            "raw_duration_sec": raw_duration_sec,
            "trimmed_duration_sec": trimmed_duration_sec,
            "trim_start_sec": float(trim_start / sample_rate),
            "trim_end_sec": float(trim_end / sample_rate),
            "voiced_duration_sec": voiced_duration_sec,
            "speech_ratio": speech_ratio,
            "overall_rms": overall_rms,
            "peak_rms": peak_rms,
        },
    )


def save_wav_mono(
    samples: np.ndarray, wav_path: Path, sample_rate: int = 16000
) -> None:
    """Save a 1D float32 mono waveform as a 16-bit PCM WAV file."""
    wav_path = Path(wav_path)
    wav_path.parent.mkdir(parents=True, exist_ok=True)

    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=1, dtype=np.float32)
    arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    arr = np.clip(arr, -1.0, 1.0)

    sf.write(str(wav_path), arr, int(sample_rate), subtype="PCM_16")
