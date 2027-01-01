"""On-disk reference audio, alignment, and acoustic feature cache."""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Tuple

from backend.acoustics import extract_utterance_acoustics
from backend.aligner import AlignedPhoneme, AlignedWord, AlignmentResult, Wav2Vec2Aligner
from backend.audio_io import load_wav_mono, slice_reference_audio
from backend.config import AppConfig
from backend.features import match_words_to_indices
from backend.phonemizer_uk import UkPhonemizer
from backend.schemas import ClipInput

CACHE_SCHEMA_VERSION = "v2b-strict-rp"
_SAFE_ID_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_clip_id(clip_id: str) -> str:
    """Return a filesystem-safe identifier for cache filenames."""
    cleaned = _SAFE_ID_RE.sub("_", str(clip_id).strip()).strip("._-")
    if not cleaned:
        cleaned = hashlib.sha256(str(clip_id).encode("utf-8")).hexdigest()[:16]
    if len(cleaned) > 120:
        digest = hashlib.sha256(str(clip_id).encode("utf-8")).hexdigest()[:12]
        cleaned = f"{cleaned[:107]}_{digest}"
    return cleaned


def _compute_cache_key(clip: ClipInput, padding_sec: float, model_id: str) -> str:
    payload = {
        "schemaVersion": CACHE_SCHEMA_VERSION,
        "videoId": clip.videoId,
        "startSec": round(float(clip.startSec), 6),
        "endSec": round(float(clip.endSec), 6),
        "text": clip.text,
        "paddingSec": round(float(padding_sec), 6),
        "modelId": model_id,
    }
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _deserialize_alignment(data: Dict[str, Any]) -> AlignmentResult:
    """Reconstruct ``AlignmentResult`` with nested dataclasses from JSON dict."""
    words: List[AlignedWord] = []
    for w_raw in data.get("words", []):
        phonemes = [
            AlignedPhoneme(
                phoneme=str(p["phoneme"]),
                token_id=int(p["token_id"]),
                word_index=int(p["word_index"]),
                frame_start=int(p["frame_start"]),
                frame_end=int(p["frame_end"]),
                start_sec=float(p["start_sec"]),
                end_sec=float(p["end_sec"]),
                margin=float(p["margin"]),
                gop_score=float(p["gop_score"]),
                top_alternative=str(p.get("top_alternative", "")),
                whitelisted=bool(p.get("whitelisted", False)),
                mean_target_prob=float(p.get("mean_target_prob", 0.0)),
            )
            for p in w_raw.get("phonemes", [])
        ]
        words.append(
            AlignedWord(
                index=int(w_raw["index"]),
                word=str(w_raw["word"]),
                norm_word=str(w_raw.get("norm_word", "")),
                expected_ipa=str(w_raw.get("expected_ipa", "")),
                decoded_ipa=str(w_raw.get("decoded_ipa", "")),
                frame_start=int(w_raw["frame_start"]),
                frame_end=int(w_raw["frame_end"]),
                start_sec=float(w_raw["start_sec"]),
                end_sec=float(w_raw["end_sec"]),
                gop_score=float(w_raw.get("gop_score", 0.0)),
                mean_margin=float(w_raw.get("mean_margin", 0.0)),
                phonemes=phonemes,
                has_orthographic_coda_r=bool(w_raw.get("has_orthographic_coda_r", False)),
                has_coda_l=bool(w_raw.get("has_coda_l", False)),
                vowel_indices=[int(v) for v in w_raw.get("vowel_indices", [])],
                coda_r_max_prob=float(w_raw.get("coda_r_max_prob", 0.0)),
                coda_l_w_max_prob=float(w_raw.get("coda_l_w_max_prob", 0.0)),
                has_flap_t=bool(w_raw.get("has_flap_t", False)),
            )
        )

    return AlignmentResult(
        words=words,
        decoded_phonemes=[str(p) for p in data.get("decoded_phonemes", [])],
        speech_start_sec=float(data.get("speech_start_sec", 0.0)),
        speech_end_sec=float(data.get("speech_end_sec", 0.0)),
        frame_duration_sec=float(data.get("frame_duration_sec", 0.0)),
        num_frames=int(data.get("num_frames", 0)),
        mean_gop=float(data.get("mean_gop", 0.0)),
        mean_margin=float(data.get("mean_margin", 0.0)),
    )


@dataclass
class ReferenceEntry:
    clip_id: str
    cache_key: str
    wav_path: Path
    alignment: AlignmentResult
    acoustics: Dict[str, Any]
    slice_meta: Dict[str, Any]
    word_durations: List[float]


class ReferenceCache:
    """Manages cached reference WAVs, forced alignments, and acoustic tracks."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _paths_for(self, clip_id: str) -> Tuple[Path, Path]:
        safe_id = sanitize_clip_id(clip_id)
        return self.cache_dir / f"{safe_id}.wav", self.cache_dir / f"{safe_id}.json"

    def get_or_build(
        self,
        clip: ClipInput,
        phonemizer: UkPhonemizer,
        aligner: Wav2Vec2Aligner,
        config: AppConfig,
    ) -> Tuple[ReferenceEntry, bool]:
        """Return ``(entry, cache_hit)`` for ``clip``, building on cache miss."""
        padding_sec = float(config.audio.get("referencePaddingSec", 0.5))
        sample_rate = int(config.audio.get("sampleRate", 16000))
        model_id = str(config.model.get("wav2vec2ModelId", aligner.model_id))
        cache_key = _compute_cache_key(clip, padding_sec, model_id)

        wav_path, json_path = self._paths_for(clip.id)

        # Fast path: cache hit
        if wav_path.is_file() and json_path.is_file():
            try:
                manifest = json.loads(json_path.read_text(encoding="utf-8"))
                if manifest.get("cache_key") == cache_key:
                    alignment = _deserialize_alignment(manifest["alignment"])
                    acoustics = manifest["acoustics"]
                    slice_meta = manifest.get("slice_meta", {})
                    word_durations = [float(d) for d in manifest.get("word_durations", [])]
                    return (
                        ReferenceEntry(
                            clip_id=clip.id,
                            cache_key=cache_key,
                            wav_path=wav_path,
                            alignment=alignment,
                            acoustics=acoustics,
                            slice_meta=slice_meta,
                            word_durations=word_durations,
                        ),
                        True,
                    )
            except Exception:
                # Corrupted cache entry; fall through and rebuild cleanly.
                pass

        # Cache miss: slice -> phonemize -> align -> acoustics -> atomic write
        mp3_path = config.mp3_dir / f"{clip.videoId}.mp3"
        slice_meta = slice_reference_audio(
            mp3_path=mp3_path,
            start_sec=float(clip.startSec),
            end_sec=float(clip.endSec),
            pad_sec=padding_sec,
            out_wav=wav_path,
            sample_rate=sample_rate,
        )

        samples, sr = load_wav_mono(wav_path, expected_sr=sample_rate)
        word_phonemes = phonemizer.phonemize_text(clip.text, aligner.vocab)
        # Attach expected_ipa for aligner.force_align compatibility
        for wp in word_phonemes:
            if not hasattr(wp, "expected_ipa"):
                setattr(wp, "expected_ipa", wp.ipa)

        log_probs, frame_duration_sec = aligner.infer_log_probs(samples)
        glottal_t_word_indices = match_words_to_indices(
            clip.matches.get("glottal-t", []), word_phonemes
        )
        alignment = aligner.force_align(
            log_probs=log_probs,
            words=word_phonemes,
            frame_duration_sec=frame_duration_sec,
            glottal_t_word_indices=set(glottal_t_word_indices),
        )
        acoustics = extract_utterance_acoustics(samples, sample_rate=sr)
        word_durations = [
            max(0.0, float(w.end_sec) - float(w.start_sec)) for w in alignment.words
        ]

        manifest_out = {
            "clip_id": clip.id,
            "cache_key": cache_key,
            "slice_meta": slice_meta,
            "alignment": asdict(alignment),
            "acoustics": acoustics,
            "word_durations": word_durations,
        }

        tmp_path = json_path.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(manifest_out, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp_path, json_path)

        return (
            ReferenceEntry(
                clip_id=clip.id,
                cache_key=cache_key,
                wav_path=wav_path,
                alignment=alignment,
                acoustics=acoustics,
                slice_meta=slice_meta,
                word_durations=word_durations,
            ),
            False,
        )

    def clear(self, clip_id: str) -> bool:
        """Remove cached WAV and JSON files for ``clip_id``."""
        wav_path, json_path = self._paths_for(clip_id)
        removed = False
        for path in (wav_path, json_path):
            if path.exists():
                try:
                    path.unlink()
                    removed = True
                except OSError:
                    pass
        return removed
