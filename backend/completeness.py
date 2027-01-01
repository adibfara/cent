"""Completeness subscore and gatekeeper cap computation.

Evaluates whether the user actually spoke the target line using phoneme
Levenshtein similarity (with accent-safe allophone normalization), word
coverage, and VAD energy/duration checks.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence

_ALLOPHONE_MAP: Dict[str, str] = {
    "r": "ɹ",
    "ɫ": "l",
    "æ": "a",
    "ɛ": "e",
    "ɒ": "ɔ",
    "oʊ": "əʊ",
}


def _normalize_phoneme(ph: str) -> str:
    cleaned = ph.replace("ˈ", "").replace("ˌ", "").replace("ː", "").strip()
    if not cleaned:
        return ""
    return _ALLOPHONE_MAP.get(cleaned, cleaned)


def _normalize_sequence(seq: Sequence[str]) -> List[str]:
    out: List[str] = []
    for ph in seq:
        norm = _normalize_phoneme(str(ph))
        if norm:
            out.append(norm)
    return out


def levenshtein_similarity(seq_a: Sequence[str], seq_b: Sequence[str]) -> float:
    """Compute normalized Levenshtein similarity between two phoneme sequences.

    Allophones are normalized before comparing so valid accent variants do not
    penalize completeness.
    """
    a = _normalize_sequence(seq_a)
    b = _normalize_sequence(seq_b)

    n = len(a)
    m = len(b)
    if n == 0 and m == 0:
        return 1.0
    if n == 0 or m == 0:
        return 0.0

    prev = list(range(m + 1))
    for i in range(1, n + 1):
        curr = [i] + [0] * m
        ai = a[i - 1]
        for j in range(1, m + 1):
            cost = 0 if ai == b[j - 1] else 1
            curr[j] = min(
                prev[j] + 1,       # deletion
                curr[j - 1] + 1,   # insertion
                prev[j - 1] + cost,  # substitution
            )
        prev = curr

    dist = prev[m]
    return max(0.0, 1.0 - dist / max(n, m, 1))


def _extract_target_phonemes(alignment: Any) -> List[str]:
    direct = getattr(alignment, "target_phonemes", None)
    if direct:
        return [str(p) for p in direct]
    phonemes: List[str] = []
    for word in list(getattr(alignment, "words", []) or []):
        for ph in list(getattr(word, "phonemes", []) or []):
            label = str(getattr(ph, "phoneme", "") or "")
            if label:
                phonemes.append(label)
    return phonemes


def _compute_word_coverage(user_alignment: Any) -> float:
    words = list(getattr(user_alignment, "words", []) or [])
    if not words:
        return 0.0

    covered = 0
    for word in words:
        start = float(getattr(word, "start_sec", getattr(word, "startSec", 0.0)) or 0.0)
        end = float(getattr(word, "end_sec", getattr(word, "endSec", start)) or start)
        dur = max(0.0, end - start)
        decoded = str(getattr(word, "decoded_ipa", getattr(word, "decodedIpa", "")) or "").strip()
        phonemes = list(getattr(word, "phonemes", []) or [])
        margins = [
            float(getattr(ph, "margin", 0.0) or 0.0)
            for ph in phonemes
        ]
        mean_margin = (sum(margins) / len(margins)) if margins else 0.0

        has_content = bool(decoded) or dur >= 0.03
        if has_content and mean_margin > -6.5:
            covered += 1

    return float(covered / len(words))


def compute_completeness_and_gatekeeper(
    user_alignment: Any,
    ref_alignment: Any,
    user_vad: Dict[str, Any],
    config: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute completeness subscore (0-100) and gatekeeper cap status."""
    cfg = config.get("completeness", {})
    silence_rms = float(cfg.get("silenceRmsThreshold", 0.006))
    silence_min_voiced = float(cfg.get("silenceMinVoicedSec", 0.20))
    silence_cap = float(cfg.get("silenceCap", 10.0))
    wrong_line_thresh = float(cfg.get("wrongLinePhonemeSimThreshold", 0.32))
    wrong_line_cap = float(cfg.get("wrongLineCap", 12.0))
    partial_skip_thresh = float(cfg.get("partialSkipThreshold", 0.75))
    partial_skip_min_cap = float(cfg.get("partialSkipMinCap", 25.0))
    partial_skip_max_cap = float(cfg.get("partialSkipMaxCap", 85.0))

    user_decoded = [str(p) for p in list(getattr(user_alignment, "decoded_phonemes", []) or [])]
    ref_decoded = [str(p) for p in list(getattr(ref_alignment, "decoded_phonemes", []) or [])]
    target_phonemes = _extract_target_phonemes(ref_alignment) or _extract_target_phonemes(user_alignment)

    is_silent = (
        bool(user_vad.get("is_silent", False))
        or float(user_vad.get("overall_rms", 0.0) or 0.0) < silence_rms
        or float(user_vad.get("voiced_duration_sec", 0.0) or 0.0) < silence_min_voiced
        or len(user_decoded) < 2
    )
    if is_silent:
        return {
            "score": 0.0,
            "phoneme_coverage": 0.0,
            "word_coverage": 0.0,
            "target_sim": 0.0,
            "ref_sim": 0.0,
            "capped": True,
            "cap_value": silence_cap,
            "reason": "silence_or_no_speech",
        }

    target_sim = levenshtein_similarity(user_decoded, target_phonemes) if target_phonemes else 0.0
    ref_sim = levenshtein_similarity(user_decoded, ref_decoded) if ref_decoded else 0.0
    phoneme_sim = max(target_sim, ref_sim)
    word_coverage = _compute_word_coverage(user_alignment)

    capped = False
    cap_value: Optional[float] = None
    reason: Optional[str] = None

    if phoneme_sim < wrong_line_thresh:
        capped = True
        cap_value = wrong_line_cap
        reason = "wrong_line_or_unintelligible"
    elif word_coverage < partial_skip_thresh or phoneme_sim < 0.55:
        metric = min(word_coverage, phoneme_sim)
        frac = max(0.0, min(1.0, metric / max(partial_skip_thresh, 1e-4)))
        cap_value = partial_skip_min_cap + frac * (partial_skip_max_cap - partial_skip_min_cap)
        capped = True
        reason = "skipped_words"

    completeness_score = max(0.0, min(100.0, 100.0 * (0.65 * phoneme_sim + 0.35 * word_coverage)))

    return {
        "score": round(completeness_score, 2),
        "phoneme_coverage": round(phoneme_sim, 4),
        "word_coverage": round(word_coverage, 4),
        "target_sim": round(target_sim, 4),
        "ref_sim": round(ref_sim, 4),
        "capped": capped,
        "cap_value": round(cap_value, 2) if cap_value is not None else None,
        "reason": reason,
    }
