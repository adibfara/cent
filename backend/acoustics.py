"""Acoustic feature extraction using Praat (praat-parselmouth).

Extracts speaker-normalized F0 (semitones relative to median), intensity (dB),
and Bark-scaled formants (F1, F2, F3) for utterance- and segment-level scoring.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import parselmouth


def hz_to_bark(hz: float | np.ndarray) -> float | np.ndarray:
    """Convert frequency in Hz to the Bark scale using Traunmuller's formula."""
    if isinstance(hz, np.ndarray):
        f = np.maximum(hz.astype(np.float64), 1e-6)
        return 26.81 * f / (1960.0 + f) - 0.53
    f = max(float(hz), 1e-6)
    return 26.81 * f / (1960.0 + f) - 0.53


def _empty_acoustics(duration_sec: float = 0.0) -> dict[str, Any]:
    return {
        "times": [],
        "f0_hz": [],
        "f0_semitones": [],
        "f0_voiced_mask": [],
        "median_f0_hz": None,
        "intensity_times": [],
        "intensity_db": [],
        "median_intensity_db": None,
        "formant_times": [],
        "f1_hz": [],
        "f2_hz": [],
        "f3_hz": [],
        "f1_bark": [],
        "f2_bark": [],
        "f3_bark": [],
        "median_f1_bark": None,
        "median_f2_bark": None,
        "std_f1_bark": None,
        "std_f2_bark": None,
        "median_f3_hz": None,
        "schwa_centroid_bark": None,
        "duration_sec": float(duration_sec),
    }


def extract_utterance_acoustics(
    samples: np.ndarray,
    sample_rate: int = 16000,
) -> dict[str, Any]:
    """Extract F0, intensity, and formant tracks from a mono audio waveform.

    Returns a JSON-serializable dictionary. Audio shorter than 0.08s returns
    empty/default stats without invoking Praat pitch/formant analyzers.
    """
    arr = np.asarray(samples, dtype=np.float64).ravel()
    sr = float(sample_rate)
    duration_sec = float(len(arr) / sr) if sr > 0 else 0.0

    if arr.size == 0 or sr <= 0 or duration_sec < 0.08:
        return _empty_acoustics(duration_sec)

    snd = parselmouth.Sound(arr, sampling_frequency=sr)

    # --- Pitch (F0) ---
    pitch = snd.to_pitch(time_step=0.01, pitch_floor=70.0, pitch_ceiling=500.0)
    f0_times = pitch.xs()
    f0_values = pitch.selected_array["frequency"]
    f0_hz = np.where(np.isfinite(f0_values) & (f0_values > 0.0), f0_values, 0.0)
    voiced_mask = f0_hz > 0.0

    if np.any(voiced_mask):
        median_f0_hz = float(np.median(f0_hz[voiced_mask]))
        f0_semitones = np.zeros_like(f0_hz, dtype=np.float64)
        f0_semitones[voiced_mask] = 12.0 * np.log2(f0_hz[voiced_mask] / median_f0_hz)
    else:
        median_f0_hz = None
        f0_semitones = np.zeros_like(f0_hz, dtype=np.float64)

    # --- Intensity ---
    intensity = snd.to_intensity(time_step=0.01, minimum_pitch=75.0)
    intensity_times = intensity.xs()
    intensity_vals = intensity.values[0]
    finite_int = np.isfinite(intensity_vals)
    intensity_db = [float(v) if np.isfinite(v) else None for v in intensity_vals]
    median_intensity_db = (
        float(np.median(intensity_vals[finite_int])) if np.any(finite_int) else None
    )

    # --- Formants (F1, F2, F3) ---
    formant = snd.to_formant_burg(
        time_step=0.01,
        max_number_of_formants=5,
        maximum_formant=5500.0,
        window_length=0.025,
        pre_emphasis_from=50.0,
    )
    formant_times = np.arange(0.0, duration_sec, 0.01, dtype=np.float64)
    if formant_times.size == 0:
        formant_times = np.array([duration_sec / 2.0], dtype=np.float64)

    f1_hz_list: list[float | None] = []
    f2_hz_list: list[float | None] = []
    f3_hz_list: list[float | None] = []
    f1_bark_list: list[float | None] = []
    f2_bark_list: list[float | None] = []
    f3_bark_list: list[float | None] = []

    valid_f1_bark: list[float] = []
    valid_f2_bark: list[float] = []
    valid_f3_hz: list[float] = []

    for t in formant_times:
        v1 = float(formant.get_value_at_time(1, float(t)))
        v2 = float(formant.get_value_at_time(2, float(t)))
        v3 = float(formant.get_value_at_time(3, float(t)))

        ok1 = np.isfinite(v1) and v1 > 0.0
        ok2 = np.isfinite(v2) and v2 > 0.0
        ok3 = np.isfinite(v3) and v3 > 0.0

        f1_hz_list.append(v1 if ok1 else None)
        f2_hz_list.append(v2 if ok2 else None)
        f3_hz_list.append(v3 if ok3 else None)

        b1 = float(hz_to_bark(v1)) if ok1 else None
        b2 = float(hz_to_bark(v2)) if ok2 else None
        b3 = float(hz_to_bark(v3)) if ok3 else None

        f1_bark_list.append(b1)
        f2_bark_list.append(b2)
        f3_bark_list.append(b3)

        if ok1 and ok2 and ok3 and b1 is not None and b2 is not None:
            valid_f1_bark.append(b1)
            valid_f2_bark.append(b2)
            valid_f3_hz.append(v3)

    if valid_f1_bark:
        median_f1_bark = float(np.median(valid_f1_bark))
        median_f2_bark = float(np.median(valid_f2_bark))
        std_f1_bark = float(np.std(valid_f1_bark))
        std_f2_bark = float(np.std(valid_f2_bark))
        median_f3_hz = float(np.median(valid_f3_hz))
        schwa_centroid_bark: list[float] | None = [median_f1_bark, median_f2_bark]
    else:
        median_f1_bark = None
        median_f2_bark = None
        std_f1_bark = None
        std_f2_bark = None
        median_f3_hz = None
        schwa_centroid_bark = None

    return {
        "times": [float(t) for t in f0_times],
        "f0_hz": [float(v) for v in f0_hz],
        "f0_semitones": [float(v) for v in f0_semitones],
        "f0_voiced_mask": [bool(v) for v in voiced_mask],
        "median_f0_hz": median_f0_hz,
        "intensity_times": [float(t) for t in intensity_times],
        "intensity_db": intensity_db,
        "median_intensity_db": median_intensity_db,
        "formant_times": [float(t) for t in formant_times],
        "f1_hz": f1_hz_list,
        "f2_hz": f2_hz_list,
        "f3_hz": f3_hz_list,
        "f1_bark": f1_bark_list,
        "f2_bark": f2_bark_list,
        "f3_bark": f3_bark_list,
        "median_f1_bark": median_f1_bark,
        "median_f2_bark": median_f2_bark,
        "std_f1_bark": std_f1_bark,
        "std_f2_bark": std_f2_bark,
        "median_f3_hz": median_f3_hz,
        "schwa_centroid_bark": schwa_centroid_bark,
        "duration_sec": duration_sec,
    }


def _slice_values(
    times: list[float],
    values: list[float | None],
    start: float,
    end: float,
) -> list[float]:
    return [
        float(v)
        for t, v in zip(times, values)
        if start <= t <= end and v is not None and np.isfinite(v)
    ]


def measure_segment_acoustics(
    acoustics: dict[str, Any],
    start_sec: float,
    end_sec: float,
) -> dict[str, Any]:
    """Measure steady-state formant, F3-dip, intensity, and F0 stats in a segment."""
    duration_sec = max(0.0, float(end_sec) - float(start_sec))
    mid_start = float(start_sec) + 0.2 * duration_sec
    mid_end = float(end_sec) - 0.2 * duration_sec

    formant_times = acoustics.get("formant_times", [])
    f1_hz_vals = _slice_values(formant_times, acoustics.get("f1_hz", []), mid_start, mid_end)
    f2_hz_vals = _slice_values(formant_times, acoustics.get("f2_hz", []), mid_start, mid_end)
    f3_hz_mid = _slice_values(formant_times, acoustics.get("f3_hz", []), mid_start, mid_end)

    # Fallback to full segment if middle 60% contains no valid formant frames
    if not f1_hz_vals:
        f1_hz_vals = _slice_values(formant_times, acoustics.get("f1_hz", []), start_sec, end_sec)
    if not f2_hz_vals:
        f2_hz_vals = _slice_values(formant_times, acoustics.get("f2_hz", []), start_sec, end_sec)
    if not f3_hz_mid:
        f3_hz_mid = _slice_values(formant_times, acoustics.get("f3_hz", []), start_sec, end_sec)

    f3_hz_full = _slice_values(formant_times, acoustics.get("f3_hz", []), start_sec, end_sec)

    f1_hz = float(np.median(f1_hz_vals)) if f1_hz_vals else None
    f2_hz = float(np.median(f2_hz_vals)) if f2_hz_vals else None
    f3_hz = float(np.median(f3_hz_mid)) if f3_hz_mid else None
    f3_min_hz = float(np.min(f3_hz_full)) if f3_hz_full else None

    f1_bark = float(hz_to_bark(f1_hz)) if f1_hz is not None else None
    f2_bark = float(hz_to_bark(f2_hz)) if f2_hz is not None else None
    f3_bark = float(hz_to_bark(f3_hz)) if f3_hz is not None else None

    f2_minus_f1_bark = (
        float(f2_bark - f1_bark) if f1_bark is not None and f2_bark is not None else None
    )

    median_f1_bark = acoustics.get("median_f1_bark")
    median_f2_bark = acoustics.get("median_f2_bark")
    median_f3_hz = acoustics.get("median_f3_hz")
    median_intensity_db = acoustics.get("median_intensity_db")

    f1_norm_bark = (
        float(f1_bark - median_f1_bark)
        if f1_bark is not None and median_f1_bark is not None
        else None
    )
    f2_norm_bark = (
        float(f2_bark - median_f2_bark)
        if f2_bark is not None and median_f2_bark is not None
        else None
    )

    schwa_bark_dist = (
        float(np.hypot(f1_norm_bark, f2_norm_bark))
        if f1_norm_bark is not None and f2_norm_bark is not None
        else None
    )

    f3_dip_hz = (
        float(max(0.0, median_f3_hz - f3_min_hz))
        if median_f3_hz is not None and f3_min_hz is not None
        else 0.0
    )

    int_times = acoustics.get("intensity_times", [])
    int_vals = _slice_values(int_times, acoustics.get("intensity_db", []), start_sec, end_sec)
    mean_intensity_db = float(np.mean(int_vals)) if int_vals else None
    intensity_delta_db = (
        float(mean_intensity_db - median_intensity_db)
        if mean_intensity_db is not None and median_intensity_db is not None
        else None
    )

    f0_times = acoustics.get("times", [])
    f0_st = acoustics.get("f0_semitones", [])
    f0_mask = acoustics.get("f0_voiced_mask", [])
    voiced_st = [
        float(st)
        for t, st, v in zip(f0_times, f0_st, f0_mask)
        if start_sec <= t <= end_sec and v and np.isfinite(st)
    ]
    mean_f0_st = float(np.mean(voiced_st)) if voiced_st else None

    return {
        "duration_sec": duration_sec,
        "f1_hz": f1_hz,
        "f2_hz": f2_hz,
        "f3_hz": f3_hz,
        "f3_min_hz": f3_min_hz,
        "f1_bark": f1_bark,
        "f2_bark": f2_bark,
        "f3_bark": f3_bark,
        "f2_minus_f1_bark": f2_minus_f1_bark,
        "f2_norm_bark": f2_norm_bark,
        "f1_norm_bark": f1_norm_bark,
        "schwa_bark_dist": schwa_bark_dist,
        "f3_dip_hz": f3_dip_hz,
        "mean_intensity_db": mean_intensity_db,
        "intensity_delta_db": intensity_delta_db,
        "mean_f0_st": mean_f0_st,
    }
