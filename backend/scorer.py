"""Main pronunciation scoring orchestrator."""

from __future__ import annotations

import math
import time
import uuid
from typing import Any, Dict, List, Optional

import numpy as np

from backend.acoustics import extract_utterance_acoustics
from backend.aligner import AlignmentResult, Wav2Vec2Aligner
from backend.audio_io import load_wav_mono, transcode_user_audio, trim_silence_vad
from backend.completeness import compute_completeness_and_gatekeeper
from backend.config import AppConfig, get_config
from backend.env_setup import BACKEND_DIR
from backend.features import evaluate_features, match_words_to_indices
from backend.phonemizer_uk import UkPhonemizer
from backend.prosody import compute_prosody_subscore
from backend.ref_cache import ReferenceCache
from backend.schemas import (
    ClipInput,
    GatekeeperInfo,
    HintItem,
    PhonemeScore,
    ScoreResponse,
    Subscores,
    WordScore,
)

_GATEKEEPER_HINTS: Dict[str, str] = {
    "silence_or_no_speech": (
        "No clear speech was detected. Move closer to the microphone and speak "
        "the full line clearly."
    ),
    "wrong_line_or_unintelligible": (
        "The spoken audio did not match the target line. Listen to the clip "
        "again and repeat the exact words."
    ),
    "skipped_words": (
        "Part of the line appeared missing or unclear. Try speaking all words "
        "in the sentence at a steady pace."
    ),
}


def _clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return float(max(lo, min(hi, value)))


_KEY_RP_PHONEMES = frozenset(
    {
        "θ", "ð", "ɹ", "r", "l", "ɫ", "əl", "t", "ŋ", "h",
        "i", "iː", "ɪ", "e", "ɛ", "æ", "a", "ɑ", "ɑː", "ɒ", "ɔ", "ɔː",
        "ʊ", "u", "uː", "ʌ", "ə", "ɜ", "ɜː", "eɪ", "aɪ", "ɔɪ", "əʊ", "oʊ", "aʊ",
        "ɪə", "eə", "ʊə",
    }
)

_ACCENT_PER_NORM: Dict[str, str] = {
    "r": "ɹ",
    "ɫ": "l",
    "ɒ": "ɔ",
    "æ": "a",
    "ɛ": "e",
    "oʊ": "əʊ",
}


def _normalize_accent_per(seq: List[str]) -> List[str]:
    return [_ACCENT_PER_NORM.get(p, p) for p in seq if p]


def _levenshtein_similarity(seq_a: List[str], seq_b: List[str]) -> float:
    n, m = len(seq_a), len(seq_b)
    if n == 0 and m == 0:
        return 1.0
    if n == 0 or m == 0:
        return 0.0
    prev = list(range(m + 1))
    curr = [0] * (m + 1)
    for i in range(1, n + 1):
        curr[0] = i
        a_i = seq_a[i - 1]
        for j in range(1, m + 1):
            cost = 0 if a_i == seq_b[j - 1] else 1
            curr[j] = min(
                prev[j] + 1,
                curr[j - 1] + 1,
                prev[j - 1] + cost,
            )
        prev, curr = curr, prev
    dist = prev[m]
    return float(max(0.0, 1.0 - dist / max(n, m)))


def _compute_phoneme_accuracy_subscore(
    user_alignment: AlignmentResult,
    ref_alignment: AlignmentResult,
) -> tuple[float, float, float, float]:
    """Return ``(phoneme_accuracy, gop_component, weighted_phoneme_gop, accent_per_sim)``."""
    weighted_sum = 0.0
    total_weight = 0.0
    reliable_word_scores: List[float] = []

    for u_word, r_word in zip(user_alignment.words, ref_alignment.words):
        w_sum = 0.0
        w_wt = 0.0
        for u_p, r_p in zip(u_word.phonemes, r_word.phonemes):
            if r_p.gop_score < 35.0:
                weight = 0.25
            elif u_p.phoneme in _KEY_RP_PHONEMES:
                weight = 2.5
            else:
                weight = 1.0

            abs_s = float(u_p.gop_score)
            margin_drop = max(0.0, float(r_p.margin) - float(u_p.margin))
            rel_s = 100.0 * math.exp(-0.26 * margin_drop)

            if u_p.margin >= r_p.margin - 0.15:
                p_score = max(abs_s, 97.0 if u_p.margin >= r_p.margin else 94.0)
            else:
                p_score = 0.45 * abs_s + 0.55 * rel_s

            p_score = _clamp(p_score)
            weighted_sum += weight * p_score
            total_weight += weight
            w_sum += weight * p_score
            w_wt += weight

        if w_wt > 0.0 and r_word.gop_score >= 45.0:
            reliable_word_scores.append(w_sum / w_wt)

    if total_weight > 0.0:
        weighted_phoneme_gop = weighted_sum / total_weight
    else:
        weighted_phoneme_gop = _clamp(float(user_alignment.mean_gop))

    if reliable_word_scores:
        sorted_ws = sorted(reliable_word_scores)
        k_bot = max(1, int(math.ceil(len(sorted_ws) * 0.25)))
        bottom_25_word_mean = float(np.mean(sorted_ws[:k_bot]))
    else:
        bottom_25_word_mean = weighted_phoneme_gop

    gop_component = 0.55 * weighted_phoneme_gop + 0.45 * bottom_25_word_mean

    u_per = _normalize_accent_per(user_alignment.decoded_phonemes)
    r_per = _normalize_accent_per(ref_alignment.decoded_phonemes)
    accent_per_sim = _levenshtein_similarity(u_per, r_per)
    # Power curve removes the ~65% intelligible-consonant floor on non-native speech
    # while keeping ref-vs-ref (sim >= 0.96) above 91-100.
    per_score = 100.0 * (accent_per_sim ** 2.2)

    phoneme_accuracy = _clamp(0.55 * gop_component + 0.45 * per_score)
    return phoneme_accuracy, gop_component, weighted_phoneme_gop, accent_per_sim


class PronunciationScorer:
    """Orchestrates reference caching, alignment, acoustics, and scoring."""

    def __init__(
        self,
        config: Optional[AppConfig] = None,
        preload: bool = True,
    ) -> None:
        self.config = config if config is not None else get_config()
        self.tmp_dir = BACKEND_DIR / ".tmp"
        self.tmp_dir.mkdir(parents=True, exist_ok=True)
        self.ref_cache = ReferenceCache(self.config.ref_cache_dir)

        self.phonemizer: Optional[UkPhonemizer] = None
        self.aligner: Optional[Wav2Vec2Aligner] = None

        if preload:
            self.warmup()

    def warmup(self) -> None:
        """Load the UK RP dictionary and Wav2Vec2 acoustic model."""
        if self.phonemizer is None:
            self.phonemizer = UkPhonemizer(
                en_uk_path=self.config.en_uk_dict,
                custom_ipa_path=self.config.custom_ipa_dict,
            )
        if self.aligner is None:
            self.aligner = Wav2Vec2Aligner(
                model_id=str(self.config.model["wav2vec2ModelId"]),
                prefer_cuda=bool(self.config.model.get("preferCuda", True)),
                sample_rate=int(self.config.audio.get("sampleRate", 16000)),
            )

    def _ensure_loaded(self) -> tuple[UkPhonemizer, Wav2Vec2Aligner]:
        if self.phonemizer is None or self.aligner is None:
            self.warmup()
        assert self.phonemizer is not None and self.aligner is not None
        return self.phonemizer, self.aligner

    def score(
        self,
        clip: ClipInput,
        audio_bytes: bytes,
        filename: str = "recording.webm",
    ) -> ScoreResponse:
        t_total_start = time.perf_counter()
        phonemizer, aligner = self._ensure_loaded()
        sample_rate = int(self.config.audio.get("sampleRate", 16000))

        # Step 1: Reference cache lookup / build
        t0 = time.perf_counter()
        ref_entry, ref_cache_hit = self.ref_cache.get_or_build(
            clip=clip,
            phonemizer=phonemizer,
            aligner=aligner,
            config=self.config,
        )
        ref_ms = (time.perf_counter() - t0) * 1000.0

        # Step 2: Transcode user audio & VAD trim
        t0 = time.perf_counter()
        tmp_wav = self.tmp_dir / f"user_{uuid.uuid4().hex}.wav"
        try:
            transcode_meta = transcode_user_audio(
                audio_bytes=audio_bytes,
                filename=filename,
                out_wav=tmp_wav,
                sample_rate=sample_rate,
            )
            user_samples, sr = load_wav_mono(tmp_wav, expected_sr=sample_rate)
        finally:
            try:
                tmp_wav.unlink(missing_ok=True)
            except OSError:
                pass

        vad_cfg = self.config.audio
        trimmed_samples, vad_stats = trim_silence_vad(
            user_samples,
            sample_rate=sr,
            energy_db_below_peak=float(vad_cfg.get("vadEnergyDbBelowPeak", 28.0)),
            min_rms=float(vad_cfg.get("vadMinRms", 0.008)),
            pad_ms=int(vad_cfg.get("vadPadMs", 80)),
        )
        transcode_ms = (time.perf_counter() - t0) * 1000.0

        # Step 3: Phonemize & force-align user audio
        t0 = time.perf_counter()
        word_phonemes = phonemizer.phonemize_text(clip.text, aligner.vocab)
        for wp in word_phonemes:
            if not hasattr(wp, "expected_ipa"):
                setattr(wp, "expected_ipa", wp.ipa)

        log_probs, frame_duration_sec = aligner.infer_log_probs(trimmed_samples)
        glottal_t_word_indices = set(
            match_words_to_indices(clip.matches.get("glottal-t", []), word_phonemes)
        )
        user_alignment = aligner.force_align(
            log_probs=log_probs,
            words=word_phonemes,
            frame_duration_sec=frame_duration_sec,
            glottal_t_word_indices=glottal_t_word_indices,
        )
        align_ms = (time.perf_counter() - t0) * 1000.0

        # Step 4: Extract user acoustics
        t0 = time.perf_counter()
        user_acoustics = extract_utterance_acoustics(trimmed_samples, sample_rate=sr)
        acoustics_ms = (time.perf_counter() - t0) * 1000.0

        # Step 5: Compute the 4 subscores
        t0 = time.perf_counter()
        gop_subscore, gop_component, weighted_phoneme_gop, accent_per_sim = (
            _compute_phoneme_accuracy_subscore(user_alignment, ref_entry.alignment)
        )

        feat_result = evaluate_features(
            clip=clip,
            user_alignment=user_alignment,
            ref_alignment=ref_entry.alignment,
            user_acoustics=user_acoustics,
            ref_acoustics=ref_entry.acoustics,
            config=self.config.raw,
        )
        feat_subscore = float(feat_result["score"])

        user_word_durs = [
            max(0.0, float(w.end_sec) - float(w.start_sec)) for w in user_alignment.words
        ]
        prosody_result = compute_prosody_subscore(
            user_acoustics=user_acoustics,
            ref_acoustics=ref_entry.acoustics,
            user_word_durs=user_word_durs,
            ref_word_durs=ref_entry.word_durations,
            config=self.config.raw,
            user_span=(user_alignment.speech_start_sec, user_alignment.speech_end_sec),
            ref_span=(
                ref_entry.alignment.speech_start_sec,
                ref_entry.alignment.speech_end_sec,
            ),
        )
        prosody_subscore = _clamp(float(prosody_result["score"]))

        comp_result = compute_completeness_and_gatekeeper(
            user_alignment=user_alignment,
            ref_alignment=ref_entry.alignment,
            user_vad=vad_stats,
            config=self.config.raw,
        )
        comp_subscore = _clamp(float(comp_result["score"]))

        # Step 6: Weighted overall score + gatekeeper cap
        w = self.config.weights
        w_gop = float(w.get("phonemeAccuracy", 0.40))
        w_feat = float(w.get("featureChecks", 0.30))
        w_pros = float(w.get("prosodyRhythm", 0.20))
        w_comp = float(w.get("completeness", 0.10))

        raw_overall = (
            w_gop * gop_subscore
            + w_feat * feat_subscore
            + w_pros * prosody_subscore
            + w_comp * comp_subscore
        )
        if comp_result["capped"] and comp_result["cap_value"] is not None:
            final_overall = min(raw_overall, float(comp_result["cap_value"]))
        else:
            final_overall = raw_overall
        final_overall = int(round(_clamp(final_overall)))

        # Step 7: Build WordScore list and hints
        word_feature_map: Dict[int, List[str]] = feat_result["word_feature_map"]
        trigger_indices = set(feat_result["trigger_word_indices"])
        word_scores: List[WordScore] = []
        for u_word in user_alignment.words:
            phoneme_scores = [
                PhonemeScore(
                    phoneme=p.phoneme,
                    startSec=round(p.start_sec, 4),
                    endSec=round(p.end_sec, 4),
                    gopScore=round(p.gop_score, 2),
                    margin=round(p.margin, 4),
                    topAlternative=p.top_alternative or None,
                    whitelisted=p.whitelisted,
                )
                for p in u_word.phonemes
            ]
            word_scores.append(
                WordScore(
                    word=u_word.word,
                    index=u_word.index,
                    score=round(_clamp(u_word.gop_score), 2),
                    gopScore=round(u_word.gop_score, 2),
                    startSec=round(u_word.start_sec, 4),
                    endSec=round(u_word.end_sec, 4),
                    expectedIpa=u_word.expected_ipa,
                    decodedIpa=u_word.decoded_ipa,
                    features=list(word_feature_map.get(u_word.index, [])),
                    isTriggerWord=u_word.index in trigger_indices,
                    phonemes=phoneme_scores,
                )
            )

        hints: List[HintItem] = list(feat_result["hints"])
        if comp_result["capped"] and comp_result["reason"]:
            gk_msg = _GATEKEEPER_HINTS.get(comp_result["reason"])
            if gk_msg:
                hints.insert(
                    0,
                    HintItem(
                        feature="completeness",
                        word="",
                        severity="major",
                        message=gk_msg,
                    ),
                )

        scoring_ms = (time.perf_counter() - t0) * 1000.0
        total_ms = (time.perf_counter() - t_total_start) * 1000.0

        debug: Dict[str, Any] = {
            "totalMs": round(total_ms, 2),
            "vadVoicedSec": round(float(vad_stats.get("voiced_sec", 0.0)), 3),
            "refGop": round(float(ref_entry.alignment.mean_gop), 2),
            "f0Dtw": prosody_result.get("f0_dtw_cost"),
            "f0Corr": prosody_result.get("f0_corr"),
            "decodedIpa": " ".join(user_alignment.decoded_phonemes),
            "timings": {
                "ref_ms": round(ref_ms, 2),
                "transcode_ms": round(transcode_ms, 2),
                "align_ms": round(align_ms, 2),
                "acoustics_ms": round(acoustics_ms, 2),
                "scoring_ms": round(scoring_ms, 2),
                "total_ms": round(total_ms, 2),
            },
            "device": str(aligner.device),
            "refCacheHit": ref_cache_hit,
            "transcodeMeta": transcode_meta,
            "vadStats": vad_stats,
            "rawGop": round(float(user_alignment.mean_gop), 2),
            "refMeanGop": round(float(ref_entry.alignment.mean_gop), 2),
            "gopComponent": round(gop_component, 2),
            "weightedPhonemeGop": round(weighted_phoneme_gop, 2),
            "accentPerSim": round(accent_per_sim, 4),
            "prosodyDebug": prosody_result,
            "completenessDebug": comp_result,
            "decodedPhonemes": user_alignment.decoded_phonemes,
            "refDecodedPhonemes": ref_entry.alignment.decoded_phonemes,
            "featureDebug": feat_result["debug"],
        }

        return ScoreResponse(
            clipId=clip.id,
            overallScore=final_overall,
            subscores=Subscores(
                phonemeAccuracy=round(gop_subscore, 2),
                featureChecks=round(feat_subscore, 2),
                prosodyRhythm=round(prosody_subscore, 2),
                completeness=round(comp_subscore, 2),
            ),
            gatekeeper=GatekeeperInfo(
                capped=bool(comp_result["capped"]),
                capValue=comp_result["cap_value"],
                reason=comp_result["reason"],
                rawOverallScore=round(raw_overall, 2),
                phonemeCoverage=float(comp_result["phoneme_coverage"]),
                wordCoverage=float(comp_result["word_coverage"]),
            ),
            words=word_scores,
            features=feat_result["features"],
            hints=hints,
            debug=debug,
        )
