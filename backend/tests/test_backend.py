"""Fast, deterministic unit tests for the Modern RP pronunciation scoring backend."""

from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import backend.env_setup  # noqa: F401
from backend.acoustics import extract_utterance_acoustics, hz_to_bark
from backend.audio_io import trim_silence_vad
from backend.completeness import (
    compute_completeness_and_gatekeeper,
    levenshtein_similarity,
)
from backend.config import get_config
from backend.phonemizer_uk import UkPhonemizer, ipa_to_vocab_tokens
from backend.prosody import score_f0_contour, score_rhythm_durations

# Minimal Wav2Vec2-like IPA vocab for phonemizer unit tests (no <unk>, no ɚ).
SAMPLE_VOCAB: dict[str, int] = {
    "<pad>": 0,
    "<s>": 1,
    "</s>": 2,
    "<unk>": 3,
    "m": 4,
    "u": 5,
    "uː": 6,
    "v": 7,
    "ɹ": 8,
    "ɪ": 9,
    "ə": 10,
    "l": 11,
    "w": 12,
    "ɜː": 13,
    "d": 14,
    "s": 15,
    "əʊ": 16,
    "ʃ": 17,
    "eə": 18,
    "ʊ": 19,
    "f": 20,
    "t": 21,
    "k": 22,
    "ɔː": 23,
    "ɑː": 24,
    "θ": 25,
    "eɪ": 26,
    "ɪə": 27,
    "n": 28,
    "ŋ": 29,
    "z": 30,
    "p": 31,
    "b": 32,
    "ɡ": 33,
    "h": 34,
    "j": 35,
    "æ": 36,
    "ɛ": 37,
    "ɒ": 38,
    "ʌ": 39,
    "iː": 40,
    "i": 41,
}


def test_env_setup_caches_off_c_drive() -> None:
    for var in ("HF_HOME", "TORCH_HOME", "TMP"):
        val = os.environ.get(var, "")
        assert val, f"{var} should be set"
        assert not val.upper().startswith("C:\\"), f"{var} must not be on C:\\ (got {val})"


def test_uk_phonemizer_rp_words_and_vocab_mapping() -> None:
    cfg = get_config()
    dict_path = Path(cfg.en_uk_dict)
    assert dict_path.is_file(), f"Missing dictionary: {dict_path}"

    ph = UkPhonemizer(dict_path, cfg.custom_ipa_dict)
    words = [
        "move",
        "real-world",
        "social",
        "werewolf",
        "different",
        "could",
        "a",
        "water",
        "thought",
    ]
    for w in words:
        ipa = ph.lookup_word_ipa(w)
        assert ipa, f"Empty IPA for {w!r}"
        assert "ɚ" not in ipa, f"Unexpected US rhotic ɚ in UK IPA for {w!r}: {ipa}"

        tokens, token_ids = ipa_to_vocab_tokens(ipa, SAMPLE_VOCAB)
        assert tokens, f"No vocab tokens mapped for {w!r} (ipa={ipa!r})"
        assert "<unk>" not in tokens
        assert "ɚ" not in tokens
        assert len(tokens) == len(token_ids)

    # Inflections and hyphenated compound
    assert ph.lookup_word_ipa("moves") != ""
    assert ph.lookup_word_ipa("moving") != ""
    assert ph.lookup_word_ipa("played") != ""
    rw_ipa = ph.lookup_word_ipa("real-world")
    assert len(rw_ipa) > len(ph.lookup_word_ipa("real"))


def test_trim_silence_vad_trims_and_detects_silence() -> None:
    sr = 16000
    t_burst = np.linspace(0.0, 0.5, int(0.5 * sr), endpoint=False, dtype=np.float32)
    burst = 0.5 * np.sin(2.0 * np.pi * 220.0 * t_burst)
    pad = np.zeros(int(0.5 * sr), dtype=np.float32)
    signal = np.concatenate([pad, burst, pad])

    trimmed, meta = trim_silence_vad(signal, sample_rate=sr)
    assert meta["is_silent"] is False
    assert trimmed.size < signal.size
    assert meta["trimmed_duration_sec"] < 0.85

    silence = np.zeros(int(1.0 * sr), dtype=np.float32)
    _, sil_meta = trim_silence_vad(silence, sample_rate=sr)
    assert sil_meta["is_silent"] is True


def test_acoustics_hz_to_bark_and_extract() -> None:
    assert hz_to_bark(100.0) < hz_to_bark(500.0) < hz_to_bark(2000.0)
    arr_bark = hz_to_bark(np.array([100.0, 1000.0]))
    assert arr_bark.shape == (2,)
    assert arr_bark[1] > arr_bark[0]

    # Synthetic voiced signal (fundamental + harmonics)
    sr = 16000
    t = np.linspace(0.0, 0.6, int(0.6 * sr), endpoint=False, dtype=np.float64)
    sig = (
        0.5 * np.sin(2 * np.pi * 150.0 * t)
        + 0.25 * np.sin(2 * np.pi * 300.0 * t)
        + 0.15 * np.sin(2 * np.pi * 450.0 * t)
    ).astype(np.float32)

    ac = extract_utterance_acoustics(sig, sample_rate=sr)
    assert ac["median_f0_hz"] is not None
    assert 130.0 <= ac["median_f0_hz"] <= 170.0
    assert ac["duration_sec"] > 0.5
    assert len(ac["f0_semitones"]) == len(ac["times"])


def test_prosody_f0_and_rhythm_identical_vs_mismatched() -> None:
    t = np.linspace(0.0, 1.0, 50)
    f0_a = np.sin(2 * np.pi * t) * 4.0
    f0_b = -f0_a

    ac_a = {"f0_semitones": f0_a.tolist(), "f0_voiced_mask": [True] * len(f0_a)}
    ac_b = {"f0_semitones": f0_b.tolist(), "f0_voiced_mask": [True] * len(f0_b)}

    same_f0 = score_f0_contour(ac_a, ac_a)
    diff_f0 = score_f0_contour(ac_a, ac_b)
    assert same_f0["score"] >= 99.0
    assert diff_f0["score"] < same_f0["score"]

    durs_a = [0.2, 0.5, 0.3, 0.4]
    durs_b = [0.8, 0.1, 0.1, 0.8]
    same_rhythm = score_rhythm_durations(durs_a, durs_a)
    diff_rhythm = score_rhythm_durations(durs_a, durs_b)
    assert same_rhythm["score"] >= 99.0
    assert diff_rhythm["score"] < same_rhythm["score"]


def _make_fake_alignment(
    decoded: list[str],
    target: list[str],
    word_count: int = 3,
    mean_margin: float = 0.0,
) -> SimpleNamespace:
    words = []
    for i in range(word_count):
        ph = SimpleNamespace(phoneme=target[i % len(target)], margin=mean_margin)
        words.append(
            SimpleNamespace(
                word=f"w{i}",
                start_sec=i * 0.2,
                end_sec=(i + 1) * 0.2,
                decoded_ipa=decoded[i % len(decoded)] if decoded else "",
                phonemes=[ph],
            )
        )
    return SimpleNamespace(
        decoded_phonemes=decoded,
        target_phonemes=target,
        words=words,
    )


def test_completeness_levenshtein_and_gatekeeper_caps() -> None:
    assert levenshtein_similarity(["k", "æ", "t"], ["k", "æ", "t"]) == 1.0
    assert levenshtein_similarity(["r", "e", "d"], ["ɹ", "e", "d"]) == 1.0
    assert levenshtein_similarity(["a", "b"], ["c", "d"]) == 0.0

    cfg = {
        "completeness": {
            "silenceRmsThreshold": 0.006,
            "silenceMinVoicedSec": 0.20,
            "silenceCap": 10.0,
            "wrongLinePhonemeSimThreshold": 0.32,
            "wrongLineCap": 12.0,
        }
    }
    target = ["w", "iː", "k", "ə", "d", "m", "uː", "v"]
    ref_align = _make_fake_alignment(decoded=target, target=target)

    # Silence case
    sil_align = _make_fake_alignment(decoded=[], target=target)
    sil_res = compute_completeness_and_gatekeeper(
        sil_align,
        ref_align,
        {"is_silent": True, "overall_rms": 0.0, "voiced_duration_sec": 0.0},
        cfg,
    )
    assert sil_res["capped"] is True
    assert sil_res["cap_value"] <= 10.0

    # Wrong line case
    wrong_decoded = ["z", "ɒ", "ŋ", "b", "iː", "t", "ʃ", "p"]
    wrong_align = _make_fake_alignment(decoded=wrong_decoded, target=target)
    wrong_res = compute_completeness_and_gatekeeper(
        wrong_align,
        ref_align,
        {"is_silent": False, "overall_rms": 0.1, "voiced_duration_sec": 1.2},
        cfg,
    )
    assert wrong_res["capped"] is True
    assert wrong_res["cap_value"] <= 12.0
