"""Prosody scoring (intonation F0 contour DTW + word-duration rhythm)."""

from __future__ import annotations

from typing import Any

import numpy as np


def compute_dtw_distance(
    seq_a: np.ndarray,
    seq_b: np.ndarray,
    band_ratio: float = 0.25,
) -> tuple[float, list[tuple[int, int]]]:
    """Compute 1D Dynamic Time Warping with absolute distance and Sakoe-Chiba band.

    Returns (normalized_cost, path) where normalized_cost = total_cost / len(path).
    """
    a = np.asarray(seq_a, dtype=np.float64).ravel()
    b = np.asarray(seq_b, dtype=np.float64).ravel()
    n, m = len(a), len(b)
    if n == 0 or m == 0:
        return 0.0, []

    window = max(5, int(max(n, m) * band_ratio), abs(n - m))
    dp = np.full((n, m), np.inf, dtype=np.float64)
    dp[0, 0] = abs(a[0] - b[0])

    for i in range(n):
        j_start = max(0, i - window)
        j_end = min(m - 1, i + window)
        for j in range(j_start, j_end + 1):
            if i == 0 and j == 0:
                continue
            cost = abs(a[i] - b[j])
            best_prev = np.inf
            if i > 0:
                best_prev = min(best_prev, dp[i - 1, j])
            if j > 0:
                best_prev = min(best_prev, dp[i, j - 1])
            if i > 0 and j > 0:
                best_prev = min(best_prev, dp[i - 1, j - 1])
            dp[i, j] = cost + best_prev

    # Backtrack optimal path from (n - 1, m - 1) to (0, 0)
    path: list[tuple[int, int]] = []
    i, j = n - 1, m - 1
    while i > 0 or j > 0:
        path.append((i, j))
        candidates: list[tuple[float, int, int]] = []
        if i > 0 and j > 0:
            candidates.append((dp[i - 1, j - 1], i - 1, j - 1))
        if i > 0:
            candidates.append((dp[i - 1, j], i - 1, j))
        if j > 0:
            candidates.append((dp[i, j - 1], i, j - 1))
        _, i, j = min(candidates, key=lambda c: c[0])
    path.append((0, 0))
    path.reverse()

    total_cost = float(dp[n - 1, m - 1])
    normalized_cost = total_cost / max(1, len(path))
    return normalized_cost, path


def _median_smooth(values: np.ndarray, window: int = 5) -> np.ndarray:
    if len(values) < 3:
        return values.copy()
    w = min(window, len(values))
    if w % 2 == 0:
        w = max(1, w - 1)
    pad = w // 2
    padded = np.pad(values, (pad, pad), mode="edge")
    out = np.empty_like(values)
    for i in range(len(values)):
        out[i] = float(np.median(padded[i : i + w]))
    return out


def _moving_average_3(values: np.ndarray) -> np.ndarray:
    if len(values) < 3:
        return values.copy()
    kernel = np.array([1.0, 1.0, 1.0], dtype=np.float64) / 3.0
    padded = np.pad(values, (1, 1), mode="edge")
    return np.convolve(padded, kernel, mode="valid")


def _resample_linear(values: np.ndarray, target_len: int = 60) -> np.ndarray:
    if len(values) == target_len:
        return values.copy()
    x_old = np.linspace(0.0, 1.0, len(values))
    x_new = np.linspace(0.0, 1.0, target_len)
    return np.interp(x_new, x_old, values)


def _extract_voiced_semitones(
    acoustics: dict[str, Any],
    start_sec: float | None = None,
    end_sec: float | None = None,
) -> np.ndarray:
    times = acoustics.get("times", [])
    st = acoustics.get("f0_semitones", [])
    mask = acoustics.get("f0_voiced_mask", [])
    if start_sec is not None and end_sec is not None and len(times) == len(st):
        arr = np.array(
            [
                float(v)
                for t, v, m in zip(times, st, mask)
                if m and np.isfinite(v) and start_sec <= float(t) <= end_sec
            ],
            dtype=np.float64,
        )
    else:
        arr = np.array(
            [float(v) for v, m in zip(st, mask) if m and np.isfinite(v)],
            dtype=np.float64,
        )
    if arr.size >= 3:
        # Re-center to the aligned sentence span median so ±0.5s padding cannot skew speaker median
        arr = arr - float(np.median(arr))
        arr = np.clip(arr, -12.0, 12.0)
        arr = _median_smooth(arr, window=5)
    return arr


def score_f0_contour(
    user_acoustics: dict[str, Any],
    ref_acoustics: dict[str, Any],
    max_dtw_cost: float = 4.5,
    user_span: tuple[float, float] | None = None,
    ref_span: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """Compare voiced semitone F0 contours using DTW and warped Pearson correlation."""
    user_voiced = _extract_voiced_semitones(
        user_acoustics,
        start_sec=user_span[0] if user_span else None,
        end_sec=user_span[1] if user_span else None,
    )
    ref_voiced = _extract_voiced_semitones(
        ref_acoustics,
        start_sec=ref_span[0] if ref_span else None,
        end_sec=ref_span[1] if ref_span else None,
    )

    n_user = int(len(user_voiced))
    n_ref = int(len(ref_voiced))

    if n_user < 5 or n_ref < 5:
        fallback_score = 50.0 if n_user > 0 else 0.0
        return {
            "score": float(fallback_score),
            "dtw_cost": float(max_dtw_cost),
            "correlation": 0.0,
            "user_voiced_frames": n_user,
            "ref_voiced_frames": n_ref,
        }

    seq_a = _resample_linear(_moving_average_3(user_voiced), target_len=60)
    seq_b = _resample_linear(_moving_average_3(ref_voiced), target_len=60)

    dtw_cost, path = compute_dtw_distance(seq_a, seq_b)

    warped_a = np.array([seq_a[i] for i, _ in path], dtype=np.float64)
    warped_b = np.array([seq_b[j] for _, j in path], dtype=np.float64)

    std_a = float(np.std(warped_a))
    std_b = float(np.std(warped_b))
    if std_a < 1e-6 and std_b < 1e-6:
        corr = 1.0
    elif std_a < 1e-6 or std_b < 1e-6:
        corr = 0.0
    else:
        corr = float(np.corrcoef(warped_a, warped_b)[0, 1])
        if not np.isfinite(corr):
            corr = 0.0

    dtw_score = 100.0 * max(0.0, 1.0 - dtw_cost / max(max_dtw_cost, 1e-6))
    corr_score = 100.0 * max(0.0, corr)
    score = 0.60 * dtw_score + 0.40 * corr_score

    return {
        "score": float(score),
        "dtw_cost": float(dtw_cost),
        "correlation": float(corr),
        "user_voiced_frames": n_user,
        "ref_voiced_frames": n_ref,
    }


def score_rhythm_durations(
    user_word_durs: list[float],
    ref_word_durs: list[float],
    max_mae: float = 0.08,
) -> dict[str, Any]:
    """Compare normalized word-duration ratios via MAE and cosine similarity."""
    u = np.array([max(0.0, float(d)) for d in user_word_durs], dtype=np.float64)
    r = np.array([max(0.0, float(d)) for d in ref_word_durs], dtype=np.float64)

    if len(u) == 0 or len(r) == 0 or float(np.sum(u)) <= 0.0 or float(np.sum(r)) <= 0.0:
        return {
            "score": 0.0,
            "mae": float(max_mae),
            "cosine": 0.0,
            "user_ratios": [],
            "ref_ratios": [],
        }

    # Single-word clip: reward duration within a reasonable ratio factor of ref
    if len(u) == 1 and len(r) == 1:
        ratio = float(min(u[0], r[0]) / max(u[0], r[0], 1e-6))
        score = 100.0 if ratio >= 0.7 else 100.0 * max(0.0, ratio / 0.7)
        return {
            "score": float(score),
            "mae": float(1.0 - ratio),
            "cosine": 1.0,
            "user_ratios": [1.0],
            "ref_ratios": [1.0],
        }

    u_ratios = u / float(np.sum(u))
    r_ratios = r / float(np.sum(r))

    if len(u_ratios) != len(r_ratios):
        return {
            "score": 50.0,
            "mae": float(max_mae),
            "cosine": 0.0,
            "user_ratios": [float(v) for v in u_ratios],
            "ref_ratios": [float(v) for v in r_ratios],
        }

    mae = float(np.mean(np.abs(u_ratios - r_ratios)))
    denom = float(np.linalg.norm(u_ratios) * np.linalg.norm(r_ratios))
    cos_sim = float(np.dot(u_ratios, r_ratios) / denom) if denom > 1e-9 else 0.0

    mae_score = 100.0 * max(0.0, 1.0 - mae / max(max_mae, 1e-6))
    cos_score = 100.0 * max(0.0, (cos_sim - 0.70) / 0.30)
    score = 0.80 * mae_score + 0.20 * cos_score

    return {
        "score": float(score),
        "mae": mae,
        "cosine": cos_sim,
        "user_ratios": [float(v) for v in u_ratios],
        "ref_ratios": [float(v) for v in r_ratios],
    }


def compute_prosody_subscore(
    user_acoustics: dict[str, Any],
    ref_acoustics: dict[str, Any],
    user_word_durs: list[float],
    ref_word_durs: list[float],
    config: dict[str, Any],
    user_span: tuple[float, float] | None = None,
    ref_span: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """Combine F0 contour score and word-duration rhythm score using config weights."""
    prosody_cfg = config.get("prosody", {}) if isinstance(config, dict) else {}
    f0_weight = float(prosody_cfg.get("f0Weight", 0.55))
    rhythm_weight = float(prosody_cfg.get("rhythmWeight", 0.45))
    max_dtw_cost = float(prosody_cfg.get("f0DtwMaxCost", 4.5))
    max_mae = float(prosody_cfg.get("rhythmMaxMae", 0.08))

    f0 = score_f0_contour(
        user_acoustics,
        ref_acoustics,
        max_dtw_cost=max_dtw_cost,
        user_span=user_span,
        ref_span=ref_span,
    )
    rhythm = score_rhythm_durations(user_word_durs, ref_word_durs, max_mae=max_mae)

    score = f0_weight * f0["score"] + rhythm_weight * rhythm["score"]
    return {
        "score": float(score),
        "f0": f0,
        "rhythm": rhythm,
    }
