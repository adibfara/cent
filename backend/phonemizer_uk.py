"""British RP (en-gb) phonemizer for local pronunciation scoring.

Loads British RP transcriptions from ``scripts/data/en_UK.txt`` with optional
overrides from ``scripts/data/custom-ipa.json`` and a built-in core UK
function-word / contraction table. Never uses US CMUdict.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

# Core UK RP fallback dictionary (function words, weak forms, contractions).
# The first entry is used as the default/primary pronunciation.
CORE_UK_FALLBACK_IPA: dict[str, list[str]] = {
    "a": ["ə", "eɪ"],
    "am": ["æm", "əm"],
    "are": ["ɑː", "ə"],
    "as": ["əz", "æz"],
    "at": ["ət", "æt"],
    "and": ["ənd", "ænd"],
    "but": ["bət", "bʌt"],
    "can": ["kən", "kæn"],
    "could": ["kəd", "kʊd"],
    "do": ["duː", "də"],
    "does": ["dʌz", "dəz"],
    "for": ["fə", "fɔː"],
    "from": ["frəm", "frɒm"],
    "have": ["hæv", "əv"],
    "he": ["hiː", "ɪ"],
    "in": ["ɪn"],
    "is": ["ɪz"],
    "it": ["ɪt"],
    "no": ["nəʊ"],
    "of": ["əv", "ɒv"],
    "ok": ["ˌəʊˈkeɪ"],
    "okay": ["ˌəʊˈkeɪ"],
    "on": ["ɒn"],
    "should": ["ʃəd", "ʃʊd"],
    "that": ["ðət", "ðæt"],
    "the": ["ðə", "ðiː"],
    "they": ["ðeɪ"],
    "to": ["tə", "tuː"],
    "we": ["wiː"],
    "would": ["wəd", "wʊd"],
    "you": ["juː"],
    # Contractions
    "i'm": ["aɪm"],
    "it's": ["ɪts"],
    "don't": ["dəʊnt"],
    "can't": ["kɑːnt"],
    "won't": ["wəʊnt"],
    "that's": ["ðæts"],
    "there's": ["ðeəz"],
    "they're": ["ðeə"],
    "we're": ["wɪə"],
    "you're": ["jɔː"],
    "isn't": ["ˈɪznt"],
    "aren't": ["ɑːnt"],
    "wasn't": ["ˈwɒznt"],
    "weren't": ["wɜːnt"],
    "didn't": ["ˈdɪdnt"],
    "doesn't": ["ˈdʌznt"],
    "haven't": ["ˈhævnt"],
    "hasn't": ["ˈhæznt"],
    "hadn't": ["ˈhædnt"],
    "wouldn't": ["ˈwʊdnt"],
    "couldn't": ["ˈkʊdnt"],
    "shouldn't": ["ˈʃʊdnt"],
    "i've": ["aɪv"],
    "i'll": ["aɪl"],
    "i'd": ["aɪd"],
    "he's": ["hiːz"],
    "she's": ["ʃiːz"],
    "we've": ["wiːv"],
    "you've": ["juːv"],
    "they've": ["ðeɪv"],
    "we'll": ["wiːl"],
    "you'll": ["juːl"],
    "they'll": ["ðeɪl"],
    "he'll": ["hiːl"],
    "she'll": ["ʃiːl"],
    "he'd": ["hiːd"],
    "she'd": ["ʃiːd"],
    "we'd": ["wiːd"],
    "you'd": ["juːd"],
    "they'd": ["ðeɪd"],
    "let's": ["lɛts"],
    "what's": ["wɒts"],
    "who's": ["huːz"],
    "where's": ["weəz"],
    "here's": ["hɪəz"],
}

# Word tokenization regex preserving contractions and hyphenated compounds.
WORD_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:['’`-][A-Za-z0-9]+)*")

# Post-vocalic 'r' in coda or word-final position (e.g. world, more, car, part).
ORTHOGRAPHIC_CODA_R_RE = re.compile(r"[aeiouy]+r(?:[^aeiouy]|$)", re.IGNORECASE)

# Phoneme sets for linguistic feature flags.
VOWEL_PHONEMES: frozenset[str] = frozenset(
    {
        "əʊ",
        "ɔɪ",
        "eə",
        "ʊə",
        "aɪ",
        "eɪ",
        "aʊ",
        "iː",
        "uː",
        "ɑː",
        "ɔː",
        "ɜː",
        "ɒ",
        "æ",
        "a",
        "ɛ",
        "e",
        "ɪ",
        "ʊ",
        "ʌ",
        "ə",
        "i",
        "u",
        "o",
        "ɔ",
        "ɑ",
        "ɜ",
        "ɐ",
        "ᵻ",
        "ʉ",
        "əl",
    }
)

L_PHONEMES: frozenset[str] = frozenset({"l", "ɫ", "əl"})

SIBILANT_ENDINGS = ("s", "z", "ʃ", "ʒ", "tʃ", "dʒ")
VOICELESS_OBSTRUENTS = ("p", "t", "k", "f", "θ")

# Deterministic non-rhotic UK RP letter-to-IPA fallback rules.
_L2P_MULTI_RULES: list[tuple[str, str]] = [
    ("tion", "ʃən"),
    ("sion", "ʒən"),
    ("ough", "ʌf"),
    ("igh", "aɪ"),
    ("ear", "ɪə"),
    ("eer", "ɪə"),
    ("air", "eə"),
    ("are", "eə"),
    ("ore", "ɔː"),
    ("oor", "ɔː"),
    ("our", "aʊə"),
    ("ure", "ʊə"),
    ("er", "ə"),
    ("ir", "ɜː"),
    ("ur", "ɜː"),
    ("ar", "ɑː"),
    ("or", "ɔː"),
    ("ch", "tʃ"),
    ("sh", "ʃ"),
    ("th", "θ"),
    ("ng", "ŋ"),
    ("ph", "f"),
    ("qu", "kw"),
    ("ck", "k"),
    ("wh", "w"),
    ("ee", "iː"),
    ("ea", "iː"),
    ("oo", "uː"),
    ("oa", "əʊ"),
    ("ou", "aʊ"),
    ("ow", "aʊ"),
    ("oi", "ɔɪ"),
    ("oy", "ɔɪ"),
    ("ai", "eɪ"),
    ("ay", "eɪ"),
    ("au", "ɔː"),
    ("aw", "ɔː"),
    ("ew", "juː"),
]

_L2P_SINGLE_MAP: dict[str, str] = {
    "a": "æ",
    "b": "b",
    "c": "k",
    "d": "d",
    "e": "ɛ",
    "f": "f",
    "g": "ɡ",
    "h": "h",
    "i": "ɪ",
    "j": "dʒ",
    "k": "k",
    "l": "l",
    "m": "m",
    "n": "n",
    "o": "ɒ",
    "p": "p",
    "q": "k",
    "r": "ɹ",
    "s": "s",
    "t": "t",
    "u": "ʌ",
    "v": "v",
    "w": "w",
    "x": "ks",
    "y": "j",
    "z": "z",
}


def normalize_word(raw: str) -> str:
    """Normalize a word token for dictionary lookup.

    Lowercases, converts curly apostrophes/backticks to ASCII ``'``, and
    strips surrounding punctuation.
    """
    normalized = raw.replace("’", "'").replace("`", "'").strip().lower()
    return normalized.strip(".,!?;:\"()[]{}<>…—–")


def _clean_ipa_display(ipa: str) -> str:
    """Strip outer slashes/brackets and surrounding whitespace from IPA."""
    s = ipa.strip()
    if s.startswith("/") and s.endswith("/") and len(s) >= 2:
        s = s[1:-1]
    elif s.startswith("[") and s.endswith("]") and len(s) >= 2:
        s = s[1:-1]
    return s.strip()


def _normalize_ipa_for_vocab(ipa: str) -> str:
    """Normalize an IPA string before greedy longest-match vocab tokenization."""
    s = ipa.replace("/", "").replace("[", "").replace("]", "")
    s = s.replace("ˈ", "").replace("ˌ", "").replace(".", "")
    s = s.replace("t͡ʃ", "tʃ").replace("d͡ʒ", "dʒ")
    s = s.replace("͡", "").replace("͜", "")
    s = s.replace(" ", "").replace("\t", "")
    s = s.replace("g", "ɡ")
    s = s.replace("r", "ɹ")
    s = s.replace("ɛə", "eə")
    s = s.replace("oʊ", "əʊ")
    s = s.replace("ɜɹ", "ɜː")
    s = s.replace("əɹ", "ə")
    return s


# Explicit allowlist of valid English multi-character IPA tokens for greedy
# longest-match against wav2vec2 vocab.json (prevents matching Slavic/foreign
# tokens like 'ju', 'ts', 'iə', 'aɪə' that English espeak never emits).
_ENGLISH_MULTI_CHAR_TOKENS: frozenset[str] = frozenset(
    {
        "tʃ",
        "dʒ",
        "eɪ",
        "aɪ",
        "ɔɪ",
        "aʊ",
        "əʊ",
        "eə",
        "ʊə",
        "iː",
        "uː",
        "ɑː",
        "ɔː",
        "ɜː",
        "əl",
    }
)


def ipa_to_vocab_tokens(
    ipa: str, vocab: dict[str, int]
) -> tuple[list[str], list[int]]:
    """Map an IPA string to exact tokens and IDs in the wav2vec2 vocab.

    Uses greedy longest-match (3-char, 2-char, 1-char) restricted to valid
    English multi-character tokens. Unknown punctuation or diacritics are
    skipped silently instead of emitting ``<unk>``.
    """
    s = _normalize_ipa_for_vocab(ipa)
    tokens: list[str] = []
    token_ids: list[int] = []
    i = 0
    n = len(s)
    while i < n:
        matched = False
        for length in (3, 2, 1):
            if i + length <= n:
                chunk = s[i : i + length]
                if length > 1 and chunk not in _ENGLISH_MULTI_CHAR_TOKENS:
                    continue
                if chunk in vocab:
                    tokens.append(chunk)
                    token_ids.append(vocab[chunk])
                    i += length
                    matched = True
                    break
                if chunk.endswith("ː") and chunk[:-1] in vocab:
                    base = chunk[:-1]
                    tokens.append(base)
                    token_ids.append(vocab[base])
                    i += length
                    matched = True
                    break
        if not matched:
            i += 1
    return tokens, token_ids


def _ends_with_any(ipa: str, suffixes: tuple[str, ...]) -> bool:
    """Return True if the stripped IPA string ends with any given phoneme."""
    clean = _normalize_ipa_for_vocab(ipa)
    return any(clean.endswith(sfx) for sfx in suffixes)


def _append_s_suffix(base_ipa: str) -> str:
    if _ends_with_any(base_ipa, SIBILANT_ENDINGS):
        return base_ipa + "ɪz"
    if _ends_with_any(base_ipa, VOICELESS_OBSTRUENTS):
        return base_ipa + "s"
    return base_ipa + "z"


def _append_ed_suffix(base_ipa: str) -> str:
    if _ends_with_any(base_ipa, ("t", "d")):
        return base_ipa + "ɪd"
    if _ends_with_any(base_ipa, VOICELESS_OBSTRUENTS) or _ends_with_any(
        base_ipa, ("s", "ʃ", "tʃ")
    ):
        return base_ipa + "t"
    return base_ipa + "d"


def _append_ing_suffix(base_ipa: str) -> str:
    return base_ipa + "ɪŋ"


def _rule_based_uk_ipa(word: str) -> str:
    """Deterministic non-rhotic UK RP letter-to-IPA fallback."""
    out: list[str] = []
    i = 0
    n = len(word)
    while i < n:
        matched = False
        for pat, rep in _L2P_MULTI_RULES:
            if word.startswith(pat, i):
                out.append(rep)
                i += len(pat)
                matched = True
                break
        if not matched:
            ch = word[i]
            if ch == "r" and (i == n - 1 or word[i + 1] not in "aeiouy"):
                # Non-rhotic: drop coda/final 'r'
                i += 1
                continue
            if ch == "e" and i == n - 1 and n > 2:
                # Silent final 'e'
                i += 1
                continue
            out.append(_L2P_SINGLE_MAP.get(ch, ""))
            i += 1
    return "".join(out)


def _try_espeak_ipa(word: str) -> Optional[str]:
    """Try espeak_phonemizer package or espeak-ng/espeak CLI for en-gb IPA."""
    # 1. Python package if installed
    try:
        import espeak_phonemizer  # type: ignore[import-not-found]

        ph = espeak_phonemizer.Phonemizer(default_voice="en-gb")
        res = ph.phonemize(word, keep_clause_breakers=False).strip()
        if res:
            return _clean_ipa_display(res)
    except Exception:
        pass

    # 2. CLI binary if available
    for exe in ("espeak-ng", "espeak"):
        path = shutil.which(exe)
        if not path:
            continue
        try:
            proc = subprocess.run(
                [path, "-v", "en-gb", "--ipa", "-q", word],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            if proc.returncode == 0:
                res = proc.stdout.strip().splitlines()
                if res and res[0].strip():
                    return _clean_ipa_display(res[0])
        except Exception:
            continue
    return None


@dataclass
class WordPhonemes:
    index: int
    word: str
    norm_word: str
    ipa: str
    phonemes: list[str]
    token_ids: list[int]
    has_orthographic_coda_r: bool
    has_coda_l: bool
    vowel_indices: list[int]


class UkPhonemizer:
    """British RP (en-gb) dictionary + inflection + fallback phonemizer."""

    def __init__(
        self,
        en_uk_path: Path,
        custom_ipa_path: Optional[Path] = None,
    ) -> None:
        self._dict: dict[str, str] = {}
        self._load_core_fallback()
        self._load_en_uk(Path(en_uk_path))
        if custom_ipa_path is not None:
            self._load_custom_ipa(Path(custom_ipa_path))

    def _load_core_fallback(self) -> None:
        for word, variants in CORE_UK_FALLBACK_IPA.items():
            if variants:
                self._dict[word] = _clean_ipa_display(variants[0])

    def _load_en_uk(self, path: Path) -> None:
        if not path.is_file():
            return
        with path.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or "\t" not in line:
                    continue
                word_raw, ipa_raw = line.split("\t", 1)
                key = normalize_word(word_raw)
                if not key or key in self._dict:
                    continue
                first_ipa = ipa_raw.split(",", 1)[0]
                cleaned = _clean_ipa_display(first_ipa)
                if cleaned:
                    self._dict[key] = cleaned

    def _load_custom_ipa(self, path: Path) -> None:
        if not path.is_file():
            return
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return
        if not isinstance(data, dict):
            return
        for word_raw, val in data.items():
            key = normalize_word(str(word_raw))
            if not key:
                continue
            if isinstance(val, str) and val.strip():
                self._dict[key] = _clean_ipa_display(val)
            elif isinstance(val, list) and val and isinstance(val[0], str):
                self._dict[key] = _clean_ipa_display(val[0])

    def _lookup_direct(self, norm: str) -> Optional[str]:
        return self._dict.get(norm)

    def _lookup_inflection(self, norm: str) -> Optional[str]:
        # Possessive 's
        if norm.endswith("'s") and len(norm) > 2:
            base = self._lookup_direct(norm[:-2])
            if base:
                return _append_s_suffix(base)

        # -ies -> -y
        if norm.endswith("ies") and len(norm) > 3:
            base = self._lookup_direct(norm[:-3] + "y")
            if base:
                return _append_s_suffix(base)

        # -ied -> -y
        if norm.endswith("ied") and len(norm) > 3:
            base = self._lookup_direct(norm[:-3] + "y")
            if base:
                return _append_ed_suffix(base)

        # -ing
        if norm.endswith("ing") and len(norm) > 4:
            stem = norm[:-3]
            for candidate in (stem, stem + "e"):
                base = self._lookup_direct(candidate)
                if base:
                    return _append_ing_suffix(base)
            # Doubled consonant e.g. running -> run
            if len(stem) >= 2 and stem[-1] == stem[-2]:
                base = self._lookup_direct(stem[:-1])
                if base:
                    return _append_ing_suffix(base)

        # -ed
        if norm.endswith("ed") and len(norm) > 3:
            stem = norm[:-2]
            for candidate in (stem, stem + "e"):
                base = self._lookup_direct(candidate)
                if base:
                    return _append_ed_suffix(base)
            if len(stem) >= 2 and stem[-1] == stem[-2]:
                base = self._lookup_direct(stem[:-1])
                if base:
                    return _append_ed_suffix(base)

        # -es
        if norm.endswith("es") and len(norm) > 3:
            base = self._lookup_direct(norm[:-2])
            if base:
                return _append_s_suffix(base)

        # -s
        if norm.endswith("s") and not norm.endswith("ss") and len(norm) > 2:
            base = self._lookup_direct(norm[:-1])
            if base:
                return _append_s_suffix(base)

        return None

    def lookup_word_ipa(self, word: str) -> str:
        """Return a clean British RP IPA string (no slashes) for ``word``."""
        norm = normalize_word(word)
        if not norm:
            return ""

        direct = self._lookup_direct(norm)
        if direct is not None:
            return direct

        # Hyphenated compounds (e.g. real-world -> real + world)
        if "-" in norm:
            parts = [p for p in norm.split("-") if p]
            if len(parts) > 1:
                return "".join(self.lookup_word_ipa(p) for p in parts)

        inflected = self._lookup_inflection(norm)
        if inflected is not None:
            return inflected

        espeak_ipa = _try_espeak_ipa(norm)
        if espeak_ipa is not None:
            return espeak_ipa

        return _rule_based_uk_ipa(norm)

    def phonemize_text(
        self, text: str, vocab: dict[str, int]
    ) -> list[WordPhonemes]:
        """Tokenize ``text`` and return per-word UK RP phonemes mapped to ``vocab``."""
        results: list[WordPhonemes] = []
        for idx, match in enumerate(WORD_TOKEN_RE.finditer(text)):
            surface = match.group(0)
            norm = normalize_word(surface)
            if not norm:
                continue
            ipa = self.lookup_word_ipa(norm)
            phonemes, token_ids = ipa_to_vocab_tokens(ipa, vocab)
            has_coda_r = bool(ORTHOGRAPHIC_CODA_R_RE.search(norm))
            has_coda_l = bool(phonemes) and (
                phonemes[-1] in L_PHONEMES
                or (len(phonemes) >= 2 and phonemes[-2] in L_PHONEMES)
            )
            vowel_indices = [
                i for i, ph in enumerate(phonemes) if ph in VOWEL_PHONEMES
            ]
            results.append(
                WordPhonemes(
                    index=idx,
                    word=surface,
                    norm_word=norm,
                    ipa=ipa,
                    phonemes=phonemes,
                    token_ids=token_ids,
                    has_orthographic_coda_r=has_coda_r,
                    has_coda_l=has_coda_l,
                    vowel_indices=vowel_indices,
                )
            )
        return results
