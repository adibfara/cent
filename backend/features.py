"""Modern RP targeted feature checks driven by clip metadata and acoustics.

Evaluates feature checks from ``clip.matches`` (upweighting ``clip.primaryFeat``
and ``clip.triggerWords``), comparing the user's aligned words and acoustic
measurements against the reference speaker whenever available so that
reference-vs-reference always scores ~98-100.
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from backend.acoustics import measure_segment_acoustics
from backend.schemas import ClipInput, FeatureScore, FeatureWordCheck, HintItem

_NON_ALNUM_RE = re.compile(r"[^\w\s'-]+", re.UNICODE)
_SPLIT_TOKEN_RE = re.compile(r"[\s-]+")

_VOWEL_CHARS = set("aeiouɑɒæəɛɜɪiɔʊuʉʌyɐɵøœɨɯɪ̈ʊ̈")
_GOOSE_PHONEMES = ("uː", "ʉː", "ʉ", "u", "uw", "ʉw")
_DARK_L_PHONEMES = ("əl", "ɫ", "l̩", "l")

_FEATURE_HINTS: Dict[str, str] = {
    "goose-front": (
        "On '{word}' (GOOSE fronting), push your tongue forward with relaxed "
        "lips for a brighter /ʉw/."
    ),
    "dark-l": (
        "On '{word}' (Dark L), retract the back of your tongue on the coda /l/ "
        "so it sounds darker than a front /l/."
    ),
    "dark-l-vocalization": (
        "On '{word}' (Dark L), keep a light tongue-tip contact on /l/ instead "
        "of vocalizing it into /w/."
    ),
    "clipping": (
        "On '{word}' (Pre-fortis clipping), cut the vowel shorter before the "
        "voiceless consonant."
    ),
    "weak-forms": (
        "On '{word}' (Weak form), reduce it faster and quieter toward a neutral /ə/."
    ),
    "glottal-t": (
        "On '{word}' (Glottal T), keep the surrounding vowels crisp while "
        "closing cleanly on the /t/."
    ),
    "non-rhotic": (
        "On '{word}' (Non-rhoticity), drop the post-vocalic /r/ completely—keep "
        "the tongue flat without curling."
    ),
    "clusters": (
        "On '{word}' (Consonant cluster), pronounce each consonant cleanly "
        "without inserting an extra vowel."
    ),
    "aspiration": (
        "On '{word}' (Aspiration), add a crisp burst of air on the stressed "
        "/p/, /t/, or /k/."
    ),
    "trap-a": (
        "On '{word}' (TRAP vowel), open your jaw lower and keep the vowel "
        "flatter toward /a/."
    ),
    "linking-r": (
        "On '{word}' (Linking R), smoothly bridge the final /r/ into the "
        "following vowel."
    ),
    "schwa": (
        "On '{word}' (Schwa reduction), relax the unstressed syllable toward "
        "a quick neutral /ə/."
    ),
    "elision": (
        "On '{word}' (Elision), let the unstressed consonant drop naturally "
        "for smoother flow."
    ),
    "fall-rise": (
        "On '{word}' (Fall-rise tone), dip your pitch slightly before rising "
        "at the end."
    ),
    "stress-shift": (
        "On '{word}' (Stress shift), keep the stressed syllable prominent and "
        "the neighboring syllables lighter."
    ),
}


def _clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return float(max(lo, min(hi, value)))


def _normalize_token(text: str) -> str:
    cleaned = _NON_ALNUM_RE.sub("", text.lower()).strip("'")
    return cleaned


def _tokenize_phrase(phrase: str) -> List[str]:
    parts = _SPLIT_TOKEN_RE.split(phrase.strip())
    tokens = [_normalize_token(p) for p in parts]
    return [t for t in tokens if t]


def _get_word_text(word: Any) -> str:
    return str(getattr(word, "word", "") or "")


def _get_word_phonemes(word: Any) -> List[Any]:
    return list(getattr(word, "phonemes", []) or [])


def _get_word_times(word: Any) -> Tuple[float, float]:
    start = float(getattr(word, "start_sec", getattr(word, "startSec", 0.0)) or 0.0)
    end = float(getattr(word, "end_sec", getattr(word, "endSec", start)) or start)
    return start, max(start, end)


def _get_word_gop(word: Any) -> float:
    return float(getattr(word, "gop_score", getattr(word, "gopScore", 0.0)) or 0.0)


def _get_phoneme_label(ph: Any) -> str:
    return str(getattr(ph, "phoneme", "") or "")


def _get_phoneme_times(ph: Any) -> Tuple[float, float]:
    start = float(getattr(ph, "start_sec", getattr(ph, "startSec", 0.0)) or 0.0)
    end = float(getattr(ph, "end_sec", getattr(ph, "endSec", start)) or start)
    return start, max(start, end)


def _is_vowel_phoneme(label: str) -> bool:
    stripped = label.replace("ː", "").replace("̩", "").replace("ˈ", "").replace("ˌ", "").strip()
    return any(ch in _VOWEL_CHARS for ch in stripped)


def _total_speech_duration(aligned_words: Sequence[Any], acoustics: Optional[dict]) -> float:
    if aligned_words:
        total = sum(max(0.0, _get_word_times(w)[1] - _get_word_times(w)[0]) for w in aligned_words)
        if total > 0.0:
            return float(total)
    if acoustics:
        dur = acoustics.get("duration_sec")
        if dur and float(dur) > 0.0:
            return float(dur)
    return 1.0


def match_words_to_indices(
    match_phrases: Sequence[str],
    aligned_words: Sequence[Any],
) -> List[int]:
    """Match phrase strings from ``clip.matches`` or ``triggerWords`` to word indices.

    Handles case-insensitivity, hyphens vs spaces, surrounding punctuation, and
    multi-word phrases (e.g. ``"real-world"`` matching ``["real", "world"]``).
    """
    if not match_phrases or not aligned_words:
        return []

    word_tokens: List[List[str]] = [_tokenize_phrase(_get_word_text(w)) for w in aligned_words]
    flat_tokens: List[str] = []
    flat_to_word_idx: List[int] = []
    for idx, toks in enumerate(word_tokens):
        if toks:
            for t in toks:
                flat_tokens.append(t)
                flat_to_word_idx.append(idx)
        else:
            flat_tokens.append("")
            flat_to_word_idx.append(idx)

    matched: List[int] = []
    seen: Set[int] = set()

    for phrase in match_phrases:
        p_tokens = _tokenize_phrase(phrase)
        if not p_tokens:
            continue
        p_len = len(p_tokens)
        found_any = False
        # Exact token-sequence match over flattened word tokens
        for start in range(len(flat_tokens) - p_len + 1):
            if flat_tokens[start : start + p_len] == p_tokens:
                found_any = True
                for pos in range(start, start + p_len):
                    w_idx = flat_to_word_idx[pos]
                    if w_idx not in seen:
                        seen.add(w_idx)
                        matched.append(w_idx)
        if found_any:
            continue
        # Joined fallback (handles "realworld" vs "real-world")
        joined = "".join(p_tokens)
        for idx, toks in enumerate(word_tokens):
            if toks and "".join(toks) == joined and idx not in seen:
                seen.add(idx)
                matched.append(idx)

    return matched


def _find_goose_segment(word: Any) -> Tuple[float, float]:
    phonemes = _get_word_phonemes(word)
    for ph in phonemes:
        label = _get_phoneme_label(ph)
        if any(g in label for g in _GOOSE_PHONEMES):
            return _get_phoneme_times(ph)
    # Fallback to longest vowel phoneme in the word
    vowels = [ph for ph in phonemes if _is_vowel_phoneme(_get_phoneme_label(ph))]
    if vowels:
        best = max(vowels, key=lambda p: _get_phoneme_times(p)[1] - _get_phoneme_times(p)[0])
        return _get_phoneme_times(best)
    return _get_word_times(word)


def _find_dark_l_segment(word: Any) -> Tuple[float, float]:
    phonemes = _get_word_phonemes(word)
    for ph in reversed(phonemes):
        label = _get_phoneme_label(ph)
        if any(d in label for d in _DARK_L_PHONEMES):
            return _get_phoneme_times(ph)
    start, end = _get_word_times(word)
    return (start + 0.6 * (end - start), end)


def _total_vowel_duration(word: Any) -> float:
    phonemes = _get_word_phonemes(word)
    total = 0.0
    for ph in phonemes:
        if _is_vowel_phoneme(_get_phoneme_label(ph)):
            s, e = _get_phoneme_times(ph)
            total += max(0.0, e - s)
    return total


def _get_phoneme_gop(ph: Any) -> float:
    return float(getattr(ph, "gop_score", getattr(ph, "gopScore", 0.0)) or 0.0)


def _get_phoneme_margin(ph: Any) -> float:
    return float(getattr(ph, "margin", 0.0) or 0.0)


def _get_word_decoded_ipa(word: Any) -> str:
    return str(getattr(word, "decoded_ipa", getattr(word, "decodedIpa", "")) or "")


def _calibrated_phoneme_score(u_p: Any, r_p: Optional[Any]) -> float:
    abs_s = _get_phoneme_gop(u_p)
    if r_p is None:
        return _clamp(abs_s)
    u_margin = _get_phoneme_margin(u_p)
    r_margin = _get_phoneme_margin(r_p)
    if u_margin >= r_margin - 0.15:
        return _clamp(max(abs_s, min(100.0, 95.0 + 5.0 * (1.0 if u_margin >= r_margin else 0.5))))
    margin_drop = max(0.0, r_margin - u_margin)
    rel_s = 100.0 * math.exp(-0.22 * margin_drop)
    return _clamp(0.45 * abs_s + 0.55 * rel_s)


def _phoneme_ref_calibrated_word_score(user_word: Any, ref_word: Optional[Any]) -> float:
    u_phonemes = _get_word_phonemes(user_word)
    r_phonemes = _get_word_phonemes(ref_word) if ref_word is not None else []
    if not u_phonemes:
        u_gop = _get_word_gop(user_word)
        score = _clamp(u_gop)
    else:
        w_sum = 0.0
        w_total = 0.0
        min_reliable: Optional[float] = None
        for idx, u_p in enumerate(u_phonemes):
            r_p = r_phonemes[idx] if idx < len(r_phonemes) else None
            r_gop = _get_phoneme_gop(r_p) if r_p is not None else 100.0
            if r_p is not None and r_gop < 35.0:
                weight = 0.25
                reliable = False
            else:
                weight = 1.5 if _is_vowel_phoneme(_get_phoneme_label(u_p)) else 1.0
                reliable = True
            p_score = _calibrated_phoneme_score(u_p, r_p)
            w_sum += p_score * weight
            w_total += weight
            if reliable:
                if min_reliable is None or p_score < min_reliable:
                    min_reliable = p_score
        weighted_mean = w_sum / w_total if w_total > 0.0 else _get_word_gop(user_word)
        if min_reliable is None:
            score = weighted_mean
        else:
            score = 0.65 * weighted_mean + 0.35 * min_reliable

    if bool(getattr(user_word, "has_flap_t", False)) and not bool(
        getattr(ref_word, "has_flap_t", False) if ref_word is not None else False
    ):
        score = min(score, 58.0)

    return _clamp(score)


def _find_goose_phoneme_pair(
    user_word: Any, ref_word: Optional[Any]
) -> Tuple[Optional[Any], Optional[Any]]:
    u_phonemes = _get_word_phonemes(user_word)
    r_phonemes = _get_word_phonemes(ref_word) if ref_word is not None else []
    for idx, ph in enumerate(u_phonemes):
        label = _get_phoneme_label(ph)
        if any(g in label for g in _GOOSE_PHONEMES):
            r_ph = r_phonemes[idx] if idx < len(r_phonemes) else None
            return ph, r_ph
    vowels = [(idx, ph) for idx, ph in enumerate(u_phonemes) if _is_vowel_phoneme(_get_phoneme_label(ph))]
    if vowels:
        best_idx, best_ph = max(
            vowels, key=lambda pair: _get_phoneme_times(pair[1])[1] - _get_phoneme_times(pair[1])[0]
        )
        r_ph = r_phonemes[best_idx] if best_idx < len(r_phonemes) else None
        return best_ph, r_ph
    return None, None


def _score_goose_front(
    user_word: Any,
    ref_word: Optional[Any],
    user_acoustics: dict,
    ref_acoustics: Optional[dict],
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    gop = _get_word_gop(user_word)
    word_score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    u_goose_ph, r_goose_ph = _find_goose_phoneme_pair(user_word, ref_word)
    vowel_score = _calibrated_phoneme_score(u_goose_ph, r_goose_ph) if u_goose_ph is not None else word_score
    min_delta = float(thresholds.get("gooseFrontMinBarkF2Delta", -0.65))
    target_f2_bark = float(thresholds.get("gooseFrontTargetBarkF2", 11.2))

    us, ue = _find_goose_segment(user_word)
    u_seg = measure_segment_acoustics(user_acoustics, us, ue)
    u_f2_norm = u_seg.get("f2_norm_bark")
    u_f2_bark = u_seg.get("f2_bark")

    r_f2_norm: Optional[float] = None
    r_f2_bark: Optional[float] = None
    if ref_word is not None and ref_acoustics is not None:
        rs, re_ = _find_goose_segment(ref_word)
        r_seg = measure_segment_acoustics(ref_acoustics, rs, re_)
        r_f2_norm = r_seg.get("f2_norm_bark")
        r_f2_bark = r_seg.get("f2_bark")

    f2_score: Optional[float] = None
    if u_f2_norm is not None and r_f2_norm is not None:
        delta = u_f2_norm - r_f2_norm
        if delta >= min_delta or (u_f2_bark is not None and u_f2_bark >= target_f2_bark):
            # Map [min_delta, 0+] -> [90, 100]
            if delta >= 0.0:
                f2_score = 100.0
            else:
                frac = (delta - min_delta) / max(abs(min_delta), 1e-4)
                f2_score = 90.0 + 10.0 * _clamp(frac, 0.0, 1.0)
        else:
            deficit = min_delta - delta
            f2_score = _clamp(65.0 - 25.0 * deficit, 20.0, 65.0)
    elif u_f2_bark is not None:
        if u_f2_bark >= target_f2_bark:
            f2_score = 96.0
        else:
            deficit = target_f2_bark - u_f2_bark
            f2_score = _clamp(90.0 - 22.0 * deficit, 20.0, 90.0)

    if f2_score is None:
        score = min(vowel_score, word_score)
        method = "gop_fallback"
    else:
        score = _clamp(0.45 * min(vowel_score, word_score) + 0.55 * f2_score)
        method = "goose_f2_bark"

    if vowel_score < 60.0:
        score = min(score, vowel_score + 12.0)

    metrics = {
        "user_f2_norm_bark": u_f2_norm,
        "ref_f2_norm_bark": r_f2_norm,
        "user_f2_bark": u_f2_bark,
        "ref_f2_bark": r_f2_bark,
        "f2_score": f2_score,
        "vowel_score": vowel_score,
        "word_score": word_score,
        "gop_score": gop,
    }
    hint_key = "goose-front"
    return score, method, metrics, hint_key


def _score_dark_l(
    user_word: Any,
    ref_word: Optional[Any],
    user_acoustics: dict,
    ref_acoustics: Optional[dict],
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    gop = _get_word_gop(user_word)
    word_score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    max_f2_f1 = float(thresholds.get("darkLMaxBarkF2MinusF1", 5.2))
    max_w_prob = float(thresholds.get("darkLMaxVocalizeWProb", 0.45))

    us, ue = _find_dark_l_segment(user_word)
    u_seg = measure_segment_acoustics(user_acoustics, us, ue)
    u_diff = u_seg.get("f2_minus_f1_bark")

    r_diff: Optional[float] = None
    if ref_word is not None and ref_acoustics is not None:
        rs, re_ = _find_dark_l_segment(ref_word)
        r_seg = measure_segment_acoustics(ref_acoustics, rs, re_)
        r_diff = r_seg.get("f2_minus_f1_bark")

    u_w_prob = float(getattr(user_word, "coda_l_w_max_prob", 0.0) or 0.0)
    r_w_prob = float(getattr(ref_word, "coda_l_w_max_prob", 0.0) or 0.0) if ref_word is not None else 0.0

    # 1. Darkness score (low F2-F1 Bark)
    darkness_score: Optional[float] = None
    if u_diff is not None:
        limit = (r_diff + 0.35) if r_diff is not None else max_f2_f1
        if u_diff <= limit:
            darkness_score = 98.0
        else:
            excess = u_diff - limit
            darkness_score = _clamp(92.0 - 20.0 * excess, 20.0, 92.0)

    # 2. Non-vocalization score (low /w/ probability relative to ref)
    vocalization_penalized = False
    if u_w_prob > max_w_prob and (u_w_prob - r_w_prob) > 0.15:
        excess_w = u_w_prob - max(max_w_prob, r_w_prob)
        voc_score = _clamp(90.0 - 120.0 * excess_w, 20.0, 90.0)
        vocalization_penalized = voc_score < (darkness_score if darkness_score is not None else 90.0)
    else:
        voc_score = 100.0

    if darkness_score is None:
        acoustic_score = voc_score
        method = "dark_l_vocalize_only"
    else:
        acoustic_score = 0.65 * darkness_score + 0.35 * voc_score
        method = "dark_l_f2f1_and_w"

    score = _clamp(0.45 * word_score + 0.55 * acoustic_score)
    if word_score < 60.0:
        score = min(score, word_score + 18.0)
    hint_key = "dark-l-vocalization" if vocalization_penalized else "dark-l"
    metrics = {
        "user_f2_minus_f1_bark": u_diff,
        "ref_f2_minus_f1_bark": r_diff,
        "darkness_score": darkness_score,
        "user_w_prob": u_w_prob,
        "ref_w_prob": r_w_prob,
        "vocalization_score": voc_score,
        "word_score": word_score,
        "gop_score": gop,
    }
    return score, method, metrics, hint_key


def _score_clipping(
    user_word: Any,
    ref_word: Optional[Any],
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    gop = _get_word_gop(user_word)
    word_score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    max_delta = float(thresholds.get("clippingMaxRatioDelta", 0.14))
    max_ratio = float(thresholds.get("clippingMaxVowelWordRatio", 0.52))

    us, ue = _get_word_times(user_word)
    u_dur = max(ue - us, 1e-4)
    u_vdur = _total_vowel_duration(user_word)
    u_ratio = u_vdur / u_dur if u_vdur > 0.0 else None

    r_ratio: Optional[float] = None
    if ref_word is not None:
        rs, re_ = _get_word_times(ref_word)
        r_dur = max(re_ - rs, 1e-4)
        r_vdur = _total_vowel_duration(ref_word)
        r_ratio = r_vdur / r_dur if r_vdur > 0.0 else None

    if u_ratio is None:
        return word_score, "gop_fallback", {"gop_score": gop, "word_score": word_score}, "clipping"

    if r_ratio is not None:
        delta = u_ratio - r_ratio
        if delta <= 0.0:
            clip_score = 100.0
        elif delta <= max_delta:
            clip_score = 95.0 - (delta / max(max_delta, 1e-4)) * 10.0
        else:
            excess = delta - max_delta
            clip_score = _clamp(80.0 - 180.0 * excess, 20.0, 80.0)
    else:
        if u_ratio <= max_ratio:
            clip_score = 98.0
        else:
            excess = u_ratio - max_ratio
            clip_score = _clamp(88.0 - 160.0 * excess, 20.0, 88.0)

    score = _clamp(0.45 * word_score + 0.55 * clip_score)
    if word_score < 60.0:
        score = min(score, word_score + 18.0)
    metrics = {
        "user_vowel_word_ratio": u_ratio,
        "ref_vowel_word_ratio": r_ratio,
        "clip_score": clip_score,
        "word_score": word_score,
        "gop_score": gop,
    }
    return score, "pre_fortis_clipping", metrics, "clipping"


def _score_weak_forms(
    user_word: Any,
    ref_word: Optional[Any],
    user_acoustics: dict,
    ref_acoustics: Optional[dict],
    user_total_dur: float,
    ref_total_dur: float,
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    gop = _get_word_gop(user_word)
    word_score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    max_dur_ratio = float(thresholds.get("weakFormMaxDurationRatio", 1.45))
    max_int_delta = float(thresholds.get("weakFormMaxIntensityDeltaDb", 2.5))
    max_schwa_dist = float(thresholds.get("weakFormMaxSchwaBarkDist", 2.2))

    us, ue = _get_word_times(user_word)
    u_rel_dur = max(ue - us, 0.0) / max(user_total_dur, 1e-4)
    u_seg = measure_segment_acoustics(user_acoustics, us, ue)
    u_int_delta = u_seg.get("intensity_delta_db")
    u_schwa_dist = u_seg.get("schwa_bark_dist")

    r_rel_dur: Optional[float] = None
    r_int_delta: Optional[float] = None
    r_schwa_dist: Optional[float] = None
    if ref_word is not None and ref_acoustics is not None:
        rs, re_ = _get_word_times(ref_word)
        r_rel_dur = max(re_ - rs, 0.0) / max(ref_total_dur, 1e-4)
        r_seg = measure_segment_acoustics(ref_acoustics, rs, re_)
        r_int_delta = r_seg.get("intensity_delta_db")
        r_schwa_dist = r_seg.get("schwa_bark_dist")

    cues: List[float] = []

    # 1. Duration ratio cue
    dur_ratio: Optional[float] = None
    if r_rel_dur is not None:
        dur_ratio = u_rel_dur / max(r_rel_dur, 1e-4)
        if dur_ratio <= 1.0:
            cues.append(100.0)
        elif dur_ratio <= max_dur_ratio:
            cues.append(95.0 - 15.0 * (dur_ratio - 1.0) / max(max_dur_ratio - 1.0, 1e-4))
        else:
            cues.append(_clamp(75.0 - 40.0 * (dur_ratio - max_dur_ratio), 20.0, 75.0))

    # 2. Intensity cue
    if u_int_delta is not None:
        diff_db = (u_int_delta - r_int_delta) if r_int_delta is not None else u_int_delta
        if diff_db <= max_int_delta:
            cues.append(98.0 if diff_db <= 0.0 else 92.0)
        else:
            cues.append(_clamp(85.0 - 8.0 * (diff_db - max_int_delta), 20.0, 85.0))

    # 3. Schwa centralization cue
    if u_schwa_dist is not None:
        limit = max(r_schwa_dist + 0.8, max_schwa_dist) if r_schwa_dist is not None else max_schwa_dist
        if u_schwa_dist <= limit:
            cues.append(98.0)
        else:
            cues.append(_clamp(88.0 - 20.0 * (u_schwa_dist - limit), 20.0, 88.0))

    cue_score = sum(cues) / len(cues) if cues else word_score
    score = _clamp(0.55 * word_score + 0.45 * cue_score)
    if word_score < 65.0:
        score = min(score, word_score + 15.0)

    u_r_prob = float(getattr(user_word, "coda_r_max_prob", 0.0) or 0.0)
    r_r_prob = float(getattr(ref_word, "coda_r_max_prob", 0.0) or 0.0) if ref_word is not None else 0.0
    u_ipa = _get_word_decoded_ipa(user_word)
    r_ipa = _get_word_decoded_ipa(ref_word) if ref_word is not None else ""
    rhotic_weak = False
    if bool(getattr(user_word, "has_orthographic_coda_r", False)):
        if (u_r_prob > 0.35 and (u_r_prob - r_r_prob) > 0.15) or (
            ("ɹ" in u_ipa or "ɚ" in u_ipa) and not ("ɹ" in r_ipa or "ɚ" in r_ipa)
        ):
            score = min(score, 45.0)
            rhotic_weak = True

    metrics = {
        "duration_ratio": dur_ratio,
        "user_intensity_delta_db": u_int_delta,
        "ref_intensity_delta_db": r_int_delta,
        "user_schwa_bark_dist": u_schwa_dist,
        "ref_schwa_bark_dist": r_schwa_dist,
        "cue_score": cue_score,
        "word_score": word_score,
        "rhotic_weak_cap": rhotic_weak,
        "gop_score": gop,
    }
    return score, "weak_form_cues", metrics, "weak-forms"


def _score_glottal_t(user_word: Any, ref_word: Optional[Any] = None) -> Tuple[float, str, dict, Optional[str]]:
    # Whitelist check: aligner.py already whitelists coda /t/ -> ʔ on glottal-t words;
    # judge the rest of the word using ref-calibrated phoneme scoring.
    gop = _get_word_gop(user_word)
    score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    return score, "glottal_t_whitelist", {"gop_score": gop, "word_score": score, "whitelisted": True}, "glottal-t"


def _score_thought_cure(
    user_word: Any,
    ref_word: Optional[Any],
    user_acoustics: dict,
    ref_acoustics: Optional[dict],
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    word_score = _phoneme_ref_calibrated_word_score(user_word, ref_word)
    if bool(getattr(user_word, "has_orthographic_coda_r", False)):
        nr_score, method, metrics, hint_key = _score_non_rhotic(
            user_word, ref_word, user_acoustics, ref_acoustics, thresholds
        )
        score = _clamp(0.50 * nr_score + 0.50 * word_score)
        metrics["word_score"] = word_score
        return score, method, metrics, hint_key

    u_phonemes = _get_word_phonemes(user_word)
    r_phonemes = _get_word_phonemes(ref_word) if ref_word is not None else []
    thought_vowel_score = word_score
    for idx, u_p in enumerate(u_phonemes):
        label = _get_phoneme_label(u_p)
        if "ɔ" in label:
            r_p = r_phonemes[idx] if idx < len(r_phonemes) else None
            thought_vowel_score = _calibrated_phoneme_score(u_p, r_p)
            break

    score = _clamp(0.50 * thought_vowel_score + 0.50 * word_score)
    if thought_vowel_score < 60.0:
        score = min(score, thought_vowel_score + 15.0)
    return (
        score,
        "thought_vowel_calibrated",
        {"thought_vowel_score": thought_vowel_score, "word_score": word_score, "gop_score": _get_word_gop(user_word)},
        "thought-cure",
    )


def _score_non_rhotic(
    user_word: Any,
    ref_word: Optional[Any],
    user_acoustics: dict,
    ref_acoustics: Optional[dict],
    thresholds: dict,
) -> Tuple[float, str, dict, Optional[str]]:
    gop = _get_word_gop(user_word)
    max_r_prob = float(thresholds.get("nonRhoticMaxRProb", 0.35))
    max_f3_dip = float(thresholds.get("nonRhoticMaxF3DipHz", 320.0))

    u_r_prob = float(getattr(user_word, "coda_r_max_prob", 0.0) or 0.0)
    r_r_prob = float(getattr(ref_word, "coda_r_max_prob", 0.0) or 0.0) if ref_word is not None else 0.0

    us, ue = _get_word_times(user_word)
    u_seg = measure_segment_acoustics(user_acoustics, us, ue)
    u_f3_dip = float(u_seg.get("f3_dip_hz") or 0.0)

    r_f3_dip = 0.0
    if ref_word is not None and ref_acoustics is not None:
        rs, re_ = _get_word_times(ref_word)
        r_seg = measure_segment_acoustics(ref_acoustics, rs, re_)
        r_f3_dip = float(r_seg.get("f3_dip_hz") or 0.0)

    # 1. /ɹ/ logit probability penalty
    if u_r_prob > max_r_prob and (u_r_prob - r_r_prob) > 0.12:
        excess_r = u_r_prob - max(max_r_prob, r_r_prob)
        r_prob_score = _clamp(88.0 - 130.0 * excess_r, 15.0, 88.0)
    else:
        r_prob_score = 100.0

    # 2. F3 dip penalty
    f3_delta = max(0.0, u_f3_dip - r_f3_dip)
    if f3_delta > max_f3_dip:
        excess_f3 = f3_delta - max_f3_dip
        f3_score = _clamp(88.0 - 0.12 * excess_f3, 20.0, 88.0)
    else:
        f3_score = 100.0

    acoustic_score = min(r_prob_score, f3_score)
    score = _clamp(0.20 * gop + 0.80 * acoustic_score)
    metrics = {
        "user_coda_r_prob": u_r_prob,
        "ref_coda_r_prob": r_r_prob,
        "r_prob_score": r_prob_score,
        "user_f3_dip_hz": u_f3_dip,
        "ref_f3_dip_hz": r_f3_dip,
        "f3_score": f3_score,
        "gop_score": gop,
    }
    return score, "non_rhotic_r_and_f3", metrics, "non-rhotic"


def _relative_gop_score(user_word: Any, ref_word: Optional[Any]) -> float:
    return _phoneme_ref_calibrated_word_score(user_word, ref_word)


def _format_hint(hint_key: str, word_text: str) -> str:
    template = _FEATURE_HINTS.get(hint_key)
    if template is not None:
        return template.format(word=word_text)
    nice = hint_key.replace("-", " ").title()
    return f"On '{word_text}' ({nice}), listen closely to the model speaker and match the timing and vowel quality."


def evaluate_features(
    clip: ClipInput,
    user_alignment: Any,
    ref_alignment: Any,
    user_acoustics: dict,
    ref_acoustics: dict,
    config: dict,
) -> Dict[str, Any]:
    """Evaluate all Modern RP feature checks declared in ``clip.matches``.

    Returns a dictionary containing:
    - ``score``: weighted aggregate feature score (0-100)
    - ``features``: list of ``FeatureScore`` models
    - ``hints``: list of ``HintItem`` models
    - ``trigger_word_indices``: matched trigger word indices
    - ``word_feature_map``: mapping from word index to list of feature keys
    - ``debug``: diagnostic metadata including automatic non-rhoticity checks
    """
    user_words: List[Any] = list(getattr(user_alignment, "words", []) or [])
    ref_words: List[Any] = list(getattr(ref_alignment, "words", []) or [])

    feat_weights_cfg = config.get("featureWeights", {})
    primary_mult = float(feat_weights_cfg.get("primaryFeatMultiplier", 2.0))
    trigger_mult = float(feat_weights_cfg.get("triggerWordMultiplier", 1.5))
    default_mult = float(feat_weights_cfg.get("defaultMultiplier", 1.0))

    thresholds = config.get("featureThresholds", {})
    fail_threshold = float(thresholds.get("failHintThreshold", 70.0))

    user_total_dur = _total_speech_duration(user_words, user_acoustics)
    ref_total_dur = _total_speech_duration(ref_words, ref_acoustics)

    trigger_word_indices_list = match_words_to_indices(clip.triggerWords, user_words)
    trigger_word_indices: Set[int] = set(trigger_word_indices_list)

    word_feature_map: Dict[int, List[str]] = {}
    features_out: List[FeatureScore] = []
    hints: List[HintItem] = []

    weighted_sum = 0.0
    total_weight = 0.0
    non_rhotic_checked_indices: Set[int] = set()

    for feat, phrases in (clip.matches or {}).items():
        indices = match_words_to_indices(phrases, user_words)
        if not indices:
            continue

        is_primary = clip.primaryFeat is not None and feat == clip.primaryFeat
        feat_weight = primary_mult if is_primary else default_mult

        checks: List[FeatureWordCheck] = []
        w_sum = 0.0
        w_total = 0.0

        for idx in indices:
            if idx < 0 or idx >= len(user_words):
                continue
            u_word = user_words[idx]
            r_word = ref_words[idx] if idx < len(ref_words) else None
            word_text = _get_word_text(u_word)
            is_trigger = idx in trigger_word_indices

            word_feature_map.setdefault(idx, [])
            if feat not in word_feature_map[idx]:
                word_feature_map[idx].append(feat)

            if feat == "goose-front":
                score, method, metrics, hint_key = _score_goose_front(
                    u_word, r_word, user_acoustics, ref_acoustics, thresholds
                )
            elif feat == "dark-l":
                score, method, metrics, hint_key = _score_dark_l(
                    u_word, r_word, user_acoustics, ref_acoustics, thresholds
                )
            elif feat == "clipping":
                score, method, metrics, hint_key = _score_clipping(
                    u_word, r_word, thresholds
                )
            elif feat == "weak-forms":
                score, method, metrics, hint_key = _score_weak_forms(
                    u_word,
                    r_word,
                    user_acoustics,
                    ref_acoustics,
                    user_total_dur,
                    ref_total_dur,
                    thresholds,
                )
            elif feat == "glottal-t":
                score, method, metrics, hint_key = _score_glottal_t(u_word, r_word)
            elif feat in ("non-rhotic", "non-rhoticity"):
                score, method, metrics, hint_key = _score_non_rhotic(
                    u_word, r_word, user_acoustics, ref_acoustics, thresholds
                )
                non_rhotic_checked_indices.add(idx)
            elif feat == "thought-cure":
                score, method, metrics, hint_key = _score_thought_cure(
                    u_word, r_word, user_acoustics, ref_acoustics, thresholds
                )
                if bool(getattr(u_word, "has_orthographic_coda_r", False)):
                    non_rhotic_checked_indices.add(idx)
            else:
                score = _phoneme_ref_calibrated_word_score(u_word, r_word)
                method = "phoneme_ref_calibrated"
                metrics = {"gop_score": _get_word_gop(u_word), "word_score": score}
                hint_key = feat

            passed = score >= fail_threshold
            checks.append(
                FeatureWordCheck(
                    word=word_text,
                    wordIndex=idx,
                    score=round(score, 2),
                    passed=passed,
                    isTriggerWord=is_trigger,
                    method=method,
                    metrics=metrics,
                )
            )

            w_mult = trigger_mult if is_trigger else 1.0
            w_sum += score * w_mult
            w_total += w_mult

            if not passed and hint_key is not None:
                severity = "major" if score < 50.0 else "minor"
                hints.append(
                    HintItem(
                        feature=feat,
                        word=word_text,
                        severity=severity,
                        message=_format_hint(hint_key, word_text),
                    )
                )

        if w_total > 0.0:
            feat_score = _clamp(w_sum / w_total)
            features_out.append(
                FeatureScore(
                    feature=feat,
                    score=round(feat_score, 2),
                    weight=feat_weight,
                    isPrimary=is_primary,
                    passed=feat_score >= fail_threshold,
                    checks=checks,
                )
            )
            weighted_sum += feat_score * feat_weight
            total_weight += feat_weight

    # Global Non-Rhoticity & American Flap-T scans
    linking_r_indices: Set[int] = set(
        idx for idx, feats in word_feature_map.items() if "linking-r" in feats
    )
    max_r_prob = float(thresholds.get("nonRhoticMaxRProb", 0.35))
    auto_non_rhotic: List[Dict[str, Any]] = []
    global_nr_checks: List[FeatureWordCheck] = []
    for idx, u_word in enumerate(user_words):
        if idx in non_rhotic_checked_indices or idx in linking_r_indices:
            continue
        if not bool(getattr(u_word, "has_orthographic_coda_r", False)):
            continue
        r_word = ref_words[idx] if idx < len(ref_words) else None
        r_r_prob = float(getattr(r_word, "coda_r_max_prob", 0.0) or 0.0) if r_word is not None else 0.0
        if r_r_prob >= 0.55:
            continue
        u_r_prob = float(getattr(u_word, "coda_r_max_prob", 0.0) or 0.0)
        u_ipa = _get_word_decoded_ipa(u_word)
        r_ipa = _get_word_decoded_ipa(r_word) if r_word is not None else ""
        rhotic_slip = (u_r_prob > max_r_prob and (u_r_prob - r_r_prob) > 0.15) or (
            ("ɹ" in u_ipa or "ɚ" in u_ipa) and not ("ɹ" in r_ipa or "ɚ" in r_ipa)
        )
        score, method, metrics, _ = _score_non_rhotic(
            u_word, r_word, user_acoustics, ref_acoustics, thresholds
        )
        auto_non_rhotic.append(
            {
                "word": _get_word_text(u_word),
                "wordIndex": idx,
                "score": round(score, 2),
                "passed": not rhotic_slip and score >= fail_threshold,
                "method": method,
                "metrics": metrics,
            }
        )
        if rhotic_slip:
            word_text = _get_word_text(u_word)
            slip_score = min(score, 50.0)
            global_nr_checks.append(
                FeatureWordCheck(
                    word=word_text,
                    wordIndex=idx,
                    score=round(slip_score, 2),
                    passed=False,
                    isTriggerWord=idx in trigger_word_indices,
                    method=method,
                    metrics=metrics,
                )
            )
            hints.append(
                HintItem(
                    feature="non-rhotic",
                    word=word_text,
                    severity="major" if slip_score < 50.0 else "minor",
                    message=_format_hint("non-rhotic", word_text),
                )
            )

    if global_nr_checks:
        nr_score = sum(c.score for c in global_nr_checks) / len(global_nr_checks)
        nr_weight = 1.5
        features_out.append(
            FeatureScore(
                feature="non-rhotic",
                score=round(nr_score, 2),
                weight=nr_weight,
                isPrimary=False,
                passed=False,
                checks=global_nr_checks,
            )
        )
        weighted_sum += nr_score * nr_weight
        total_weight += nr_weight

    global_flap_checks: List[FeatureWordCheck] = []
    for idx, u_word in enumerate(user_words):
        r_word = ref_words[idx] if idx < len(ref_words) else None
        if bool(getattr(u_word, "has_flap_t", False)) and not bool(
            getattr(r_word, "has_flap_t", False) if r_word is not None else False
        ):
            word_text = _get_word_text(u_word)
            global_flap_checks.append(
                FeatureWordCheck(
                    word=word_text,
                    wordIndex=idx,
                    score=45.0,
                    passed=False,
                    isTriggerWord=idx in trigger_word_indices,
                    method="flap_t_detection",
                    metrics={"has_flap_t": True},
                )
            )
            hints.append(
                HintItem(
                    feature="flap-t",
                    word=word_text,
                    severity="major",
                    message=f"On '{word_text}', release a crisp British /t/ instead of an American flap /ɾ/.",
                )
            )

    if global_flap_checks:
        flap_weight = 1.2
        features_out.append(
            FeatureScore(
                feature="flap-t",
                score=45.0,
                weight=flap_weight,
                isPrimary=False,
                passed=False,
                checks=global_flap_checks,
            )
        )
        weighted_sum += 45.0 * flap_weight
        total_weight += flap_weight

    if total_weight > 0.0:
        weighted_mean_feat = _clamp(weighted_sum / total_weight)
        if features_out:
            min_feat_score = min(f.score for f in features_out)
            overall_feature_score = _clamp(0.75 * weighted_mean_feat + 0.25 * min_feat_score)
        else:
            overall_feature_score = weighted_mean_feat
    elif user_words:
        w_sum = 0.0
        w_total = 0.0
        for idx, u_word in enumerate(user_words):
            r_word = ref_words[idx] if idx < len(ref_words) else None
            w_mult = trigger_mult if idx in trigger_word_indices else 1.0
            w_sum += _relative_gop_score(u_word, r_word) * w_mult
            w_total += w_mult
        overall_feature_score = _clamp(w_sum / w_total) if w_total > 0.0 else 0.0
    else:
        overall_feature_score = 0.0

    return {
        "score": round(overall_feature_score, 2),
        "features": features_out,
        "hints": hints,
        "trigger_word_indices": sorted(trigger_word_indices),
        "word_feature_map": word_feature_map,
        "debug": {
            "auto_non_rhotic_checks": auto_non_rhotic,
            "primary_feat": clip.primaryFeat,
            "total_feature_weight": total_weight,
        },
    }
