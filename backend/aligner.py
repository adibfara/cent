"""Wav2Vec2 phoneme logit extraction, CTC Viterbi forced alignment, and Margin/LPR GOP scoring."""

from __future__ import annotations

import backend.env_setup  # noqa: F401 - ensure HF_HOME/TORCH_HOME are set off C:

import json
import math
from dataclasses import dataclass, field
from typing import Any, Optional, Sequence

import numpy as np
import torch
import torch.nn.functional as F
from huggingface_hub import hf_hub_download
from transformers import Wav2Vec2FeatureExtractor, Wav2Vec2ForCTC

from backend.config import get_config

# Special token strings commonly present in Wav2Vec2 CTC vocab.json
_SPECIAL_TOKENS: frozenset[str] = frozenset({"<pad>", "<s>", "</s>", "<unk>", "|"})

# UK RP allophone equivalence groups so valid phonetic variants in wav2vec2-espeak
# are not unfairly penalized during GOP scoring.
ALLOPHONE_GROUPS: tuple[frozenset[str], ...] = (
    frozenset({"r", "ɹ"}),
    frozenset({"l", "ɫ", "əl"}),
    frozenset({"æ", "a"}),
    frozenset({"ɛ", "e"}),
    frozenset({"ə", "ɐ", "ᵻ"}),
    frozenset({"uː", "ʉ"}),
    frozenset({"oʊ", "əʊ"}),
    frozenset({"ɒ", "ɔ"}),
    frozenset({"ɔː", "oː"}),
)

_ALLOPHONE_MAP: dict[str, frozenset[str]] = {}
for _group in ALLOPHONE_GROUPS:
    for _tok in _group:
        _ALLOPHONE_MAP[_tok] = _ALLOPHONE_MAP.get(_tok, frozenset()) | _group

_GLOTTAL_T_PHONEMES: frozenset[str] = frozenset({"t", "ʔ"})
_CODA_R_TOKENS: tuple[str, ...] = ("ɹ", "r", "ɚ", "ɝ")
_CODA_L_W_TOKENS: tuple[str, ...] = ("w", "ʊ", "o", "u")

_VOWEL_PHONEMES: frozenset[str] = frozenset(
    {
        "əʊ", "ɔɪ", "eə", "ʊə", "aɪ", "eɪ", "aʊ",
        "iː", "uː", "ɑː", "ɔː", "ɜː",
        "ɒ", "æ", "a", "ɛ", "e", "ɪ", "ʊ", "ʌ", "ə",
        "i", "u", "o", "ɔ", "ɑ", "ɜ", "ɐ", "ᵻ", "ʉ", "əl",
    }
)
_ACCENT_BEARING_PHONEMES: frozenset[str] = _VOWEL_PHONEMES | frozenset(
    {"θ", "ð", "ɹ", "r", "l", "ɫ", "əl", "t", "ŋ", "h"}
)


@dataclass
class AlignedPhoneme:
    phoneme: str
    token_id: int
    word_index: int
    frame_start: int
    frame_end: int
    start_sec: float
    end_sec: float
    margin: float
    gop_score: float
    top_alternative: str
    whitelisted: bool
    mean_target_prob: float


@dataclass
class AlignedWord:
    index: int
    word: str
    norm_word: str
    expected_ipa: str
    decoded_ipa: str
    frame_start: int
    frame_end: int
    start_sec: float
    end_sec: float
    gop_score: float
    mean_margin: float
    phonemes: list[AlignedPhoneme] = field(default_factory=list)
    has_orthographic_coda_r: bool = False
    has_coda_l: bool = False
    vowel_indices: list[int] = field(default_factory=list)
    coda_r_max_prob: float = 0.0
    coda_l_w_max_prob: float = 0.0
    has_flap_t: bool = False


@dataclass
class AlignmentResult:
    words: list[AlignedWord]
    decoded_phonemes: list[str]
    speech_start_sec: float
    speech_end_sec: float
    frame_duration_sec: float
    num_frames: int
    mean_gop: float
    mean_margin: float


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def _margin_to_gop(margin: float, margin_center: float, margin_scale: float) -> float:
    scale = max(margin_scale, 1e-6)
    return 100.0 * _sigmoid((margin - margin_center) / scale)


class Wav2Vec2Aligner:
    """Wav2Vec2 CTC phoneme aligner with vectorized Viterbi and Margin/LPR GOP."""

    def __init__(
        self,
        model_id: str = "facebook/wav2vec2-lv-60-espeak-cv-ft",
        prefer_cuda: bool = True,
        sample_rate: int = 16000,
    ) -> None:
        self.model_id = model_id
        self.sample_rate = int(sample_rate)
        self.device = torch.device(
            "cuda" if (prefer_cuda and torch.cuda.is_available()) else "cpu"
        )

        # Load feature extractor, acoustic model, and vocab.json directly to avoid
        # any espeak/phonemizer runtime dependency from AutoProcessor/Tokenizer.
        self.feature_extractor = Wav2Vec2FeatureExtractor.from_pretrained(model_id)
        self.model = Wav2Vec2ForCTC.from_pretrained(model_id).to(self.device)
        self.model.eval()

        vocab_path = hf_hub_download(model_id, "vocab.json")
        with open(vocab_path, "r", encoding="utf-8") as fh:
            raw_vocab: dict[str, int] = json.load(fh)

        self.vocab: dict[str, int] = {str(k): int(v) for k, v in raw_vocab.items()}
        self.id_to_token: dict[int, str] = {v: k for k, v in self.vocab.items()}
        self.blank_id: int = int(self.vocab.get("<pad>", 0))

        self.special_ids: set[int] = {
            self.vocab[tok] for tok in _SPECIAL_TOKENS if tok in self.vocab
        }
        self.special_ids.add(self.blank_id)

        vocab_size = max(self.id_to_token.keys(), default=0) + 1
        self._vocab_size = vocab_size
        self._non_special_mask = np.ones(vocab_size, dtype=bool)
        for sid in self.special_ids:
            if 0 <= sid < vocab_size:
                self._non_special_mask[sid] = False

        self._coda_r_ids = [self.vocab[t] for t in _CODA_R_TOKENS if t in self.vocab]
        self._coda_l_w_ids = [self.vocab[t] for t in _CODA_L_W_TOKENS if t in self.vocab]

    def infer_log_probs(self, samples: np.ndarray) -> tuple[np.ndarray, float]:
        """Run Wav2Vec2 inference and return `(log_probs[T, V], frame_duration_sec)`."""
        wav = np.asarray(samples, dtype=np.float32).reshape(-1)
        if wav.size < 400:
            wav = np.pad(wav, (0, 400 - wav.size), mode="constant")

        inputs = self.feature_extractor(
            wav,
            sampling_rate=self.sample_rate,
            return_tensors="pt",
            padding=False,
        )
        input_values = inputs["input_values"].to(self.device)
        attention_mask = inputs.get("attention_mask")
        if attention_mask is not None:
            attention_mask = attention_mask.to(self.device)

        with torch.no_grad():
            outputs = self.model(input_values=input_values, attention_mask=attention_mask)
            logits = outputs.logits[0]  # (T, V)
            log_probs = F.log_softmax(logits, dim=-1)

        log_probs_np = log_probs.detach().cpu().numpy().astype(np.float32, copy=False)
        num_frames = max(int(log_probs_np.shape[0]), 1)
        frame_duration_sec = (float(len(wav)) / float(self.sample_rate)) / float(num_frames)
        return log_probs_np, frame_duration_sec

    def greedy_decode(self, log_probs: np.ndarray) -> list[str]:
        """Standard CTC greedy decode returning IPA phoneme tokens."""
        if log_probs.size == 0:
            return []
        best_ids = np.argmax(log_probs, axis=-1)
        decoded: list[str] = []
        prev_id: int | None = None
        for idx in best_ids:
            tid = int(idx)
            if tid == prev_id:
                continue
            prev_id = tid
            if tid in self.special_ids:
                continue
            tok = self.id_to_token.get(tid)
            if tok is not None:
                decoded.append(tok)
        return decoded

    def _allowed_token_ids(
        self, phoneme: str, token_id: int, glottal_t_whitelisted: bool
    ) -> set[int]:
        allowed_tokens = set(_ALLOPHONE_MAP.get(phoneme, frozenset({phoneme})))
        allowed_tokens.add(phoneme)
        if glottal_t_whitelisted and phoneme == "t":
            allowed_tokens.update(_GLOTTAL_T_PHONEMES)
        ids = {self.vocab[tok] for tok in allowed_tokens if tok in self.vocab}
        if 0 <= token_id < self._vocab_size:
            ids.add(token_id)
        return ids

    def _viterbi_align(
        self, log_probs: np.ndarray, targets: list[int]
    ) -> np.ndarray:
        """Vectorized CTC Viterbi forced alignment in log-space."""
        num_frames = int(log_probs.shape[0])
        num_targets = len(targets)
        blank = self.blank_id

        if num_frames == 0 or num_targets == 0:
            return np.zeros(num_frames, dtype=np.int32)

        # Expanded CTC state sequence: [blank, t0, blank, t1, ..., blank, t_{N-1}, blank]
        state_len = 2 * num_targets + 1
        states = np.full(state_len, blank, dtype=np.int32)
        states[1::2] = np.asarray(targets, dtype=np.int32)

        # Precompute skip-blank eligibility: allowed when S[s] != blank and S[s] != S[s-2]
        can_skip = np.zeros(state_len, dtype=bool)
        if state_len > 2:
            can_skip[2:] = (states[2:] != blank) & (states[2:] != states[:-2])

        neg_inf = np.float32(-1e30)
        dp_prev = np.full(state_len, neg_inf, dtype=np.float32)
        backpointers = np.zeros((num_frames, state_len), dtype=np.int32)

        # Initialization at frame 0
        dp_prev[0] = log_probs[0, blank]
        if state_len > 1:
            dp_prev[1] = log_probs[0, states[1]]

        state_indices = np.arange(state_len, dtype=np.int32)

        for t in range(1, num_frames):
            emit = log_probs[t, states]  # (L,)

            # Stay: s -> s
            best_score = dp_prev.copy()
            best_src = state_indices.copy()

            # Advance 1: s-1 -> s
            if state_len > 1:
                adv1_score = dp_prev[:-1]
                better1 = adv1_score > best_score[1:]
                best_score[1:] = np.where(better1, adv1_score, best_score[1:])
                best_src[1:] = np.where(better1, state_indices[:-1], best_src[1:])

            # Skip blank: s-2 -> s
            if state_len > 2:
                skip_score = np.where(can_skip[2:], dp_prev[:-2], neg_inf)
                better2 = skip_score > best_score[2:]
                best_score[2:] = np.where(better2, skip_score, best_score[2:])
                best_src[2:] = np.where(better2, state_indices[:-2], best_src[2:])

            dp_prev = best_score + emit
            backpointers[t] = best_src

        # End state: either final blank (L-1) or final target (L-2)
        if state_len > 1 and dp_prev[state_len - 2] > dp_prev[state_len - 1]:
            cur_state = state_len - 2
        else:
            cur_state = state_len - 1

        path = np.zeros(num_frames, dtype=np.int32)
        for t in range(num_frames - 1, -1, -1):
            path[t] = cur_state
            cur_state = int(backpointers[t, cur_state])

        return path

    def force_align(
        self,
        log_probs: np.ndarray,
        words: Sequence[Any],
        frame_duration_sec: float,
        glottal_t_whitelisted: bool = False,
        glottal_t_word_indices: Optional[set[int]] = None,
    ) -> AlignmentResult:
        """Align target word phonemes to Wav2Vec2 log-probs and compute Margin/LPR GOP."""
        cfg = get_config()
        gop_cfg = cfg.gop if hasattr(cfg, "gop") else cfg["gop"]
        margin_center = float(gop_cfg.get("marginCenter", 0.5))
        margin_scale = float(gop_cfg.get("marginScale", 1.35))

        num_frames = int(log_probs.shape[0])
        decoded_phonemes = self.greedy_decode(log_probs)

        if not words or num_frames == 0:
            return AlignmentResult(
                words=[],
                decoded_phonemes=decoded_phonemes,
                speech_start_sec=0.0,
                speech_end_sec=0.0,
                frame_duration_sec=float(frame_duration_sec),
                num_frames=num_frames,
                mean_gop=0.0,
                mean_margin=0.0,
            )

        # Flatten targets across all words while remembering word ownership
        targets: list[int] = []
        target_phonemes: list[str] = []
        target_word_indices: list[int] = []
        target_phoneme_indices: list[int] = []

        for w_idx, w in enumerate(words):
            token_ids = list(getattr(w, "token_ids", []))
            raw_phonemes = list(getattr(w, "phonemes", []))
            if not raw_phonemes:
                raw_phonemes = [
                    self.id_to_token.get(int(tid), "") for tid in token_ids
                ]
            for p_idx, tid in enumerate(token_ids):
                tid_int = int(tid)
                targets.append(tid_int)
                phoneme_str = (
                    str(raw_phonemes[p_idx])
                    if p_idx < len(raw_phonemes)
                    else self.id_to_token.get(tid_int, "")
                )
                target_phonemes.append(phoneme_str)
                target_word_indices.append(w_idx)
                target_phoneme_indices.append(p_idx)

        path = self._viterbi_align(log_probs, targets)

        # Collect frame ranges for each target phoneme state (2*i + 1)
        num_targets = len(targets)
        phoneme_ranges: list[tuple[int, int]] = []
        last_end = 0
        for i in range(num_targets):
            state_id = 2 * i + 1
            frames = np.flatnonzero(path == state_id)
            if frames.size > 0:
                f0 = int(frames[0])
                f1 = int(frames[-1])
                last_end = f1
            else:
                # Fallback for ultra-short audio where a phoneme gets 0 frames
                f0 = min(last_end, num_frames - 1)
                f1 = f0
            phoneme_ranges.append((f0, f1))

        # Group aligned phonemes by word and score each phoneme with Margin/LPR GOP
        aligned_by_word: list[list[AlignedPhoneme]] = [[] for _ in words]
        all_gops: list[float] = []
        all_margins: list[float] = []

        for i in range(num_targets):
            w_idx = target_word_indices[i]
            p_idx = target_phoneme_indices[i]
            phoneme = target_phonemes[i]
            tid = targets[i]
            f0, f1 = phoneme_ranges[i]

            seg_lp = log_probs[f0 : f1 + 1]  # (dur, V)
            mean_lp = np.mean(seg_lp, axis=0)  # (V,)

            is_glottal_t_eligible = (
                phoneme == "t"
                and p_idx > 0
                and (
                    (glottal_t_word_indices is not None and w_idx in glottal_t_word_indices)
                    or (glottal_t_word_indices is None and glottal_t_whitelisted)
                )
            )

            allowed_ids = self._allowed_token_ids(
                phoneme, tid, glottal_t_whitelisted=is_glottal_t_eligible
            )
            allowed_list = sorted(allowed_ids)

            comp_mask = self._non_special_mask.copy()
            for aid in allowed_list:
                if 0 <= aid < self._vocab_size:
                    comp_mask[aid] = False

            if np.any(comp_mask):
                masked_lp = np.where(comp_mask, mean_lp, -1e30)
                best_comp_id = int(np.argmax(masked_lp))
                best_comp_lp = float(masked_lp[best_comp_id])
                top_alt = self.id_to_token.get(best_comp_id, "")
            else:
                best_comp_lp = -20.0
                top_alt = ""

            target_lp = float(np.max(mean_lp[allowed_list]))
            blank_allowed = (
                is_glottal_t_eligible
                and float(mean_lp[self.blank_id]) > -1.5
                and top_alt != "ɾ"
            )
            if blank_allowed:
                target_lp = max(target_lp, float(mean_lp[self.blank_id]))

            margin = target_lp - best_comp_lp
            gop_score = _margin_to_gop(margin, margin_center, margin_scale)

            whitelisted = False
            if is_glottal_t_eligible and top_alt != "ɾ":
                glottal_id = self.vocab.get("ʔ")
                t_or_blank_strong = (
                    (blank_allowed and float(mean_lp[self.blank_id]) > -1.5)
                    or (0 <= tid < self._vocab_size and float(mean_lp[tid]) > -2.5)
                    or (glottal_id is not None and float(mean_lp[glottal_id]) > -3.0)
                )
                if t_or_blank_strong and top_alt not in {"d", "s"}:
                    gop_score = max(gop_score, 90.0)
                    whitelisted = True

            # Mean posterior probability for the target phoneme over its frames
            mean_target_prob = float(
                np.mean(np.exp(np.clip(seg_lp[:, tid], -50.0, 0.0)))
                if 0 <= tid < self._vocab_size
                else 0.0
            )

            aligned_p = AlignedPhoneme(
                phoneme=phoneme,
                token_id=tid,
                word_index=w_idx,
                frame_start=f0,
                frame_end=f1,
                start_sec=float(f0) * float(frame_duration_sec),
                end_sec=float(f1 + 1) * float(frame_duration_sec),
                margin=float(margin),
                gop_score=float(gop_score),
                top_alternative=top_alt,
                whitelisted=whitelisted,
                mean_target_prob=mean_target_prob,
            )
            aligned_by_word[w_idx].append(aligned_p)
            all_gops.append(gop_score)
            all_margins.append(margin)

        # Build AlignedWord records
        aligned_words: list[AlignedWord] = []
        for w_idx, w in enumerate(words):
            p_list = aligned_by_word[w_idx]
            if p_list:
                w_f0 = min(p.frame_start for p in p_list)
                w_f1 = max(p.frame_end for p in p_list)
                w_start = min(p.start_sec for p in p_list)
                w_end = max(p.end_sec for p in p_list)
                w_margin = float(np.mean([p.margin for p in p_list]))

                weights = [
                    1.5 if p.phoneme in _ACCENT_BEARING_PHONEMES else 1.0
                    for p in p_list
                ]
                total_weight = sum(weights)
                weighted_mean_gop = (
                    sum(wt * p.gop_score for wt, p in zip(weights, p_list)) / total_weight
                    if total_weight > 0
                    else 0.0
                )
                non_wl_gops = sorted(p.gop_score for p in p_list if not p.whitelisted)
                if not non_wl_gops:
                    non_wl_gops = sorted(p.gop_score for p in p_list)
                if len(non_wl_gops) >= 5:
                    worst_gop = float(np.mean(non_wl_gops[:2]))
                else:
                    worst_gop = float(non_wl_gops[0])
                w_gop = 0.65 * weighted_mean_gop + 0.35 * worst_gop
            else:
                w_f0 = 0
                w_f1 = 0
                w_start = 0.0
                w_end = 0.0
                w_gop = 0.0
                w_margin = 0.0

            word_lp = log_probs[w_f0 : w_f1 + 1]
            word_decoded = "".join(self.greedy_decode(word_lp))

            has_flap_t = ("ɾ" in word_decoded) and any(p.phoneme == "t" for p in p_list)
            if has_flap_t:
                w_gop = min(w_gop, 65.0)

            # Coda /r/ posterior probability ONLY in post-vocalic/coda frames,
            # excluding target phoneme frames that actually expect /r/ or /ɹ/.
            coda_r_max_prob = 0.0
            if self._coda_r_ids and p_list:
                vowel_frames = [
                    p.frame_start for p in p_list if p.phoneme in _VOWEL_PHONEMES
                ]
                if vowel_frames:
                    vowel_start_frame = min(vowel_frames)
                    expected_r_ranges = [
                        (p.frame_start, p.frame_end)
                        for p in p_list
                        if p.phoneme in {"ɹ", "r"}
                    ]
                    coda_frame_indices = [
                        f
                        for f in range(vowel_start_frame, w_f1 + 1)
                        if not any(rf0 <= f <= rf1 for rf0, rf1 in expected_r_ranges)
                    ]
                    if coda_frame_indices:
                        coda_lp = log_probs[coda_frame_indices]
                        coda_r_max_prob = float(
                            np.max(
                                np.exp(
                                    np.clip(coda_lp[:, self._coda_r_ids], -50.0, 0.0)
                                )
                            )
                        )

            # Vocalized /l/ (w/ʊ/o/u) posterior probability in coda /l/ frames
            coda_l_w_max_prob = 0.0
            if self._coda_l_w_ids and p_list:
                l_phonemes = [p for p in p_list if p.phoneme in {"l", "ɫ", "əl"}]
                if l_phonemes:
                    l_seg = log_probs[
                        l_phonemes[-1].frame_start : l_phonemes[-1].frame_end + 1
                    ]
                    if l_seg.size > 0:
                        coda_l_w_max_prob = float(
                            np.max(
                                np.exp(
                                    np.clip(
                                        l_seg[:, self._coda_l_w_ids], -50.0, 0.0
                                    )
                                )
                            )
                        )

            word_str = str(getattr(w, "word", ""))
            aligned_words.append(
                AlignedWord(
                    index=int(getattr(w, "index", w_idx)),
                    word=word_str,
                    norm_word=str(getattr(w, "norm_word", word_str.lower())),
                    expected_ipa=str(getattr(w, "expected_ipa", "")),
                    decoded_ipa=word_decoded,
                    frame_start=w_f0,
                    frame_end=w_f1,
                    start_sec=w_start,
                    end_sec=w_end,
                    gop_score=w_gop,
                    mean_margin=w_margin,
                    phonemes=p_list,
                    has_orthographic_coda_r=bool(
                        getattr(w, "has_orthographic_coda_r", False)
                    ),
                    has_coda_l=bool(getattr(w, "has_coda_l", False)),
                    vowel_indices=list(getattr(w, "vowel_indices", [])),
                    coda_r_max_prob=coda_r_max_prob,
                    coda_l_w_max_prob=coda_l_w_max_prob,
                    has_flap_t=has_flap_t,
                )
            )

        speech_start_sec = min(w.start_sec for w in aligned_words) if aligned_words else 0.0
        speech_end_sec = max(w.end_sec for w in aligned_words) if aligned_words else 0.0
        mean_gop = float(np.mean(all_gops)) if all_gops else 0.0
        mean_margin = float(np.mean(all_margins)) if all_margins else 0.0

        return AlignmentResult(
            words=aligned_words,
            decoded_phonemes=decoded_phonemes,
            speech_start_sec=speech_start_sec,
            speech_end_sec=speech_end_sec,
            frame_duration_sec=float(frame_duration_sec),
            num_frames=num_frames,
            mean_gop=mean_gop,
            mean_margin=mean_margin,
        )
