"""
Builds the Modern RP / Standard Southern British (SSB / CUBE) word database
from open-dict-data/ipa-dict (en_UK.txt) and OpenSubtitles spoken frequency (en_50k.txt).

Outputs:
  - src/core/lexicon/ssbWords.json   (Top 1,000 daily spoken words with full metadata)
  - src/core/lexicon/ssbLookup.json  (Next ~4,000 common words for transcript auto-marking)
"""

import json
import os
import re
from collections import Counter

SCRATCH = r"C:\Users\SNAKY\.gemini\antigravity\brain\776edb2f-8ba8-41d8-a94d-b515704225af\scratch"
OUT_DIR = r"h:\Projects\Web\accent\src\core\lexicon"

# Common spoken words / days / contractions that may be missing or non-standard in en_UK.txt
CURATED_IPA_OVERRIDES = {
    "a": "ə",
    "i": "ɑj",
    "the": "ðə",
    "to": "tə",
    "for": "fə",
    "of": "əv",
    "and": "ənd",
    "in": "ɪn",
    "that": "ðat",
    "it": "ɪt",
    "is": "ɪz",
    "was": "wəz",
    "were": "wə",
    "are": "ɑː",
    "can": "kan",
    "could": "kʰʊd",
    "would": "wʊd",
    "should": "ʃʊd",
    "have": "hav",
    "has": "haz",
    "had": "had",
    "you": "jʉw",
    "your": "joː",
    "we": "wɪj",
    "they": "ðɛj",
    "them": "ðɛm",
    "their": "ðɛː",
    "there": "ðɛː",
    "here": "hɪə",
    "where": "wɛː",
    "what": "wɒt",
    "when": "wɛn",
    "why": "wɑj",
    "who": "hʉw",
    "how": "hɑw",
    "quite": "kwɑjt",
    "actually": "ˈakʃəlɪj",
    "probably": "ˈpɹɒbəblɪj",
    "definitely": "ˈdɛfɪnətlɪj",
    "literally": "ˈlɪtɹəlɪj",
    "comfortable": "ˈkʰʌmftəbəɫ",
    "schedule": "ˈʃɛdjʉwɫ",
    "water": "ˈwoːtə",
    "better": "ˈbɛtə",
    "little": "ˈlɪtəɫ",
    "bottle": "ˈbɒtəɫ",
    "people": "ˈpʰɪjpəɫ",
    "world": "wəːɫd",
    "really": "ˈɹɪəlɪj",
    "because": "bɪˈkʰɒz",
    "evening": "ˈɪjvnɪŋ",
    "morning": "ˈmoːnɪŋ",
    "afternoon": "ˌɑːftəˈnʉwn",
    "monday": "ˈmʌndɛj",
    "tuesday": "ˈtʃʉwzdɛj",
    "wednesday": "ˈwɛnzdɛj",
    "thursday": "ˈθəːzdɛj",
    "friday": "ˈfɹɑjdɛj",
    "saturday": "ˈsatədɛj",
    "sunday": "ˈsʌndɛj",
    "today": "təˈdɛj",
    "tomorrow": "təˈmɒɹəw",
    "tonight": "təˈnɑjt",
    "yesterday": "ˈjɛstədɛj",
    "always": "ˈoːɫwɛjz",
    "often": "ˈɒfən",
    "again": "əˈgɛn",
    "against": "əˈgɛnst",
    "already": "oːɫˈɹɛdɪj",
    "almost": "ˈoːɫməwst",
    "although": "oːɫˈðəw",
    "through": "θɹʉw",
    "though": "ðəw",
    "thought": "θoːt",
    "enough": "ɪˈnʌf",
    "sure": "ʃoː",
    "poor": "pʰoː",
    "tour": "tʰoː",
    "pure": "pʰjoː",
    "idea": "ɑjˈdɪə",
    "area": "ˈɛːɹɪə",
    "don't": "dəwnt",
    "can't": "kʰɑːnt",
    "won't": "wəwnt",
    "didn't": "ˈdɪdənt",
    "doesn't": "ˈdʌzənt",
    "isn't": "ˈɪzənt",
    "aren't": "ɑːnt",
    "wasn't": "ˈwɒzənt",
    "weren't": "wəːnt",
    "haven't": "ˈhavənt",
    "hasn't": "ˈhazənt",
    "hadn't": "ˈhadənt",
    "wouldn't": "ˈwʊdənt",
    "couldn't": "ˈkʰʊdənt",
    "shouldn't": "ˈʃʊdənt",
    "i'm": "ɑjm",
    "i've": "ɑjv",
    "i'll": "ɑjɫ",
    "i'd": "ɑjd",
    "you're": "joː",
    "you've": "jʉwv",
    "you'll": "jʉwɫ",
    "you'd": "jʉwd",
    "we're": "wɪə",
    "we've": "wɪjv",
    "we'll": "wɪjɫ",
    "they're": "ðɛː",
    "they've": "ðɛjv",
    "they'll": "ðɛjɫ",
    "it's": "ɪts",
    "that's": "ðats",
    "what's": "wɒts",
    "there's": "ðɛːz",
    "here's": "hɪəz",
    "he's": "hɪjz",
    "she's": "ʃɪjz",
    "let's": "lɛts",
    "going": "ˈgəwɪŋ",
    "doing": "ˈdʉwɪŋ",
    "saying": "ˈsɛjɪŋ",
    "getting": "ˈgɛtɪŋ",
    "putting": "ˈpʰʊtɪŋ",
    "looking": "ˈlʊkɪŋ",
    "making": "ˈmɛjkɪŋ",
    "taking": "ˈtʰɛjkɪŋ",
    "coming": "ˈkʰʌmɪŋ",
    "trying": "ˈtɹɑjɪŋ",
    "working": "ˈwəːkɪŋ",
    "talking": "ˈtʰoːkɪŋ",
    "thinking": "ˈθɪŋkɪŋ",
    "feeling": "ˈfɪjlɪŋ",
    "everything": "ˈɛvɹɪjθɪŋ",
    "something": "ˈsʌmθɪŋ",
    "anything": "ˈɛnɪjθɪŋ",
    "nothing": "ˈnʌθɪŋ",
    "everyone": "ˈɛvɹɪjwʌn",
    "someone": "ˈsʌmwʌn",
    "anyone": "ˈɛnɪjwʌn",
    "everyone's": "ˈɛvɹɪjwʌnz",
    "everybody": "ˈɛvɹɪjbɒdɪj",
    "somebody": "ˈsʌmbɒdɪj",
    "anybody": "ˈɛnɪjbɒdɪj",
    "nobody": "ˈnəwbɒdɪj",
    "somewhere": "ˈsʌmwɛː",
    "anywhere": "ˈɛnɪjwɛː",
    "everywhere": "ˈɛvɹɪjwɛː",
    "okay": "əwˈkʰɛj",
    "yeah": "jɛː",
    "hey": "hɛj",
    "hello": "həˈləw",
    "please": "pʰlɪjz",
    "thanks": "θaŋks",
    "sorry": "ˈsɒɹɪj",
    "maybe": "ˈmɛjbɪj",
    "alright": "oːɫˈɹɑjt",
    "anyway": "ˈɛnɪjwɛj",
    "whatever": "wɒtˈɛvə",
    "whenever": "wɛnˈɛvə",
    "wherever": "wɛːɹˈɛvə",
    "however": "hɑwˈɛvə",
    "especially": "ɪˈspɛʃəlɪj",
    "different": "ˈdɪfɹənt",
    "important": "ɪmˈpʰoːtənt",
    "interesting": "ˈɪntɹəstɪŋ",
    "restaurant": "ˈɹɛstɹɒnt",
    "government": "ˈgʌvənmənt",
    "environment": "ɪnˈvɑjɹənmənt",
    "experience": "ɪkˈspɪəɹɪəns",
    "understand": "ˌʌndəˈstand",
    "remember": "ɹɪˈmɛmbə",
    "together": "təˈgɛðə",
    "another": "əˈnʌðə",
    "without": "wɪðˈɑwt",
    "between": "bɪˈtwɪjn",
    "through": "θɹʉw",
    "around": "əˈɹɑwnd",
    "about": "əˈbɑwt",
    "before": "bɪˈfoː",
    "after": "ˈɑːftə",
    "under": "ˈʌndə",
    "over": "ˈəwvə",
    "never": "ˈnɛvə",
    "ever": "ˈɛvə",
    "every": "ˈɛvɹɪj",
    "very": "ˈvɛɹɪj",
    "only": "ˈəwnlɪj",
    "also": "ˈoːɫsəw",
    "into": "ˈɪntʉw",
    "onto": "ˈɒntʉw",
    "until": "ənˈtʰɪɫ",
    "because": "bɪˈkʰɒz",
    "example": "ɪgˈzɑːmpəɫ",
    "problem": "ˈpʰɹɒbləm",
    "question": "ˈkwɛstʃən",
    "minute": "ˈmɪnɪt",
    "minutes": "ˈmɪnɪts",
    "second": "ˈsɛkənd",
    "seconds": "ˈsɛkəndz",
    "hour": "ɑwə",
    "hours": "ɑwəz",
    "video": "ˈvɪdɪjəw",
    "camera": "ˈkʰamɹə",
    "family": "ˈfaməlɪj",
    "company": "ˈkʰʌmpənɪj",
    "country": "ˈkʰʌntɹɪj",
    "business": "ˈbɪznəs",
    "beautiful": "ˈbjʉwtɪfəɫ",
    "wonderful": "ˈwʌndəfəɫ",
    "terrible": "ˈtʰɛɹəbəɫ",
    "horrible": "ˈhɒɹəbəɫ",
    "possible": "ˈpʰɒsəbəɫ",
    "available": "əˈvɛjləbəɫ",
    "actually": "ˈakʃəlɪj",
    "usually": "ˈjʉwʒəlɪj",
    "finally": "ˈfɑjnəlɪj",
    "suddenly": "ˈsʌdənlɪj",
    "recently": "ˈɹɪjsəntlɪj",
    "certainly": "ˈsəːtənlɪj",
    "exactly": "ɪgˈzaklɪj",
    "basically": "ˈbɛjsɪklɪj",
    "obviously": "ˈɒbvɪjəslɪj",
    "seriously": "ˈsɪəɹɪjəslɪj",
}

WEAK_FORM_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "but", "by",
    "can", "could", "do", "does", "for", "from", "had", "has", "have",
    "he", "her", "him", "his", "me", "must", "of", "or", "our",
    "shall", "she", "should", "some", "than", "that", "the", "them",
    "there", "to", "us", "was", "we", "were", "who", "will", "would",
    "you", "your",
}

# Words to exclude from the top-1000 spoken practice list (proper names, subtitle artifacts, profanity, etc.)
EXCLUDED_WORDS = {
    "uh", "um", "ah", "oh", "eh", "hm", "hmm", "ha", "haha", "huh", "wow", "ooh", "whoa", "ya", "yo",
    "mr", "mrs", "ms", "dr", "st", "sir", "ma'am", "ok", "tv", "la", "de", "el", "en", "le", "un",
    "fuck", "fucking", "fucked", "shit", "bitch", "ass", "asshole", "damn", "crap", "bastard", "dick", "piss", "cunt",
    "gonna", "wanna", "gotta", "kinda", "sorta", "ain't", "y'all", "em", "til", "cause",
    "jack", "john", "mike", "sam", "tom", "david", "james", "paul", "peter", "mark", "chris", "alex",
    "michael", "george", "henry", "frank", "harry", "charlie", "sarah", "mary", "anna", "jane", "kate",
    "lisa", "emily", "claire", "rachel", "max", "ben", "dan", "joe", "bob", "bill", "jim", "nick", "steve",
    "tony", "ray", "lee", "jay", "ed", "al", "god", "jesus", "christ", "lord", "america", "american",
    "new york", "london", "english", "british", "french", "german", "chinese", "russian", "spanish",
    "th", "rd", "nd", "ll", "ve", "re", "d", "m", "s", "t", "o", "c", "b", "e", "f", "g", "h", "j", "k",
    "l", "n", "p", "q", "r", "u", "v", "w", "x", "y", "z",
}

IPA_VOWELS = set("aɑɒɔeɛəɜiɪoʊuʉʌæɐ")
VOICELESS_OBSTRUENTS = ("tʃ", "p", "t", "k", "f", "θ", "s", "ʃ")

# Onset clusters for SSB (especially s-clusters & complex clusters)
ONSET_CLUSTERS = (
    "stɹ", "spɹ", "skɹ", "spl", "skw",
    "sp", "st", "sk", "sm", "sn", "sl", "sw",
    "pɹ", "tɹ", "kɹ", "bɹ", "dɹ", "gɹ", "fɹ", "θɹ", "ʃɹ",
    "pl", "kl", "bl", "gl", "fl", "tw", "kw", "dw",
)

CODA_ELISION_RE = re.compile(r"(st|nd|nt|ft|kt|pt)$")
INTRUSIVE_R_END_RE = re.compile(r"(ə|ɑː|oː|ɪə|ɛː)$")


def convert_uk_ipa_to_ssb(raw_ipa: str) -> str:
    """Convert ipa-dict en_UK IPA into Modern SSB (CUBE) IPA."""
    s = raw_ipa.strip()

    # 1. Normalize characters
    s = s.replace("ɡ", "g")
    s = s.replace("ɐ", "ə")

    # 2. Diphthongs & long vowels -> Modern SSB CUBE
    # Order matters: longer sequences first!
    replacements = [
        ("eɪ", "ɛj"),
        ("aɪ", "ɑj"),
        ("əʊ", "əw"),
        ("aʊ", "ɑw"),
        ("ɔɪ", "oj"),
        ("ʊə", "oː"),
        ("eə", "ɛː"),
        ("ɛə", "ɛː"),
        ("iː", "ɪj"),
        ("uː", "ʉw"),
        ("ɔː", "oː"),
        ("ɜː", "əː"),
        ("æ", "a"),
    ]
    for old, new in replacements:
        s = s.replace(old, new)

    # Word-final or prevocalic happy vowel 'i' -> 'ɪj'
    s = re.sub(r"i(?=$|[^ː])", "ɪj", s)

    # 3. Move stress mark ˈ from before vowel to before syllable onset (heuristic for en_UK format)
    # In en_UK.txt, e.g. pˈɪjpəɫ -> ˈpɪjpəɫ, stɹˈɪjt -> ˈstɹɪjt, ɪmpˈoːtənt -> ɪmˈpoːtənt
    s = fix_stress_placement(s)

    # 4. Dark L: any 'l' NOT immediately followed by a vowel or j
    out = []
    for i, ch in enumerate(s):
        if ch == "l":
            nxt = s[i + 1] if i + 1 < len(s) else ""
            if nxt in ("ˈ", "ˌ") and i + 2 < len(s):
                nxt = s[i + 2]
            if nxt == "" or (nxt not in IPA_VOWELS and nxt != "j"):
                out.append("ɫ")
            else:
                out.append("l")
        else:
            out.append(ch)
    s = "".join(out)

    # 5. Aspiration: add ʰ after stressed syllable-initial p/t/k unless preceded by s
    s = add_aspiration(s)

    # 6. Strip ˈ on monosyllables for clean CUBE look (matching starterItems.ts)
    if count_syllables_ipa(s) <= 1:
        s = s.replace("ˈ", "").replace("ˌ", "")

    return s


def count_syllables_ipa(ipa: str) -> int:
    # Count vowel nuclei (contiguous vowel chars, treating j/w glides after vowels as part of diphthong)
    stripped = ipa.replace("ˈ", "").replace("ˌ", "").replace("ː", "").replace("ʰ", "")
    return len(re.findall(r"[aɑɒɔeɛəɜiɪoʊuʉʌ]+", stripped))


def fix_stress_placement(s: str) -> str:
    """Move ˈ from immediately before a vowel back to the onset of that syllable."""
    if "ˈ" not in s:
        return s
    idx = s.index("ˈ")
    if idx == 0:
        return s
    before = s[:idx]
    after = s[idx + 1:]

    # Find longest valid onset at the end of `before`
    # Check if `before` has any vowel; if not, ˈ goes to index 0
    if not any(ch in IPA_VOWELS for ch in before):
        return "ˈ" + before + after

    # Otherwise pull back 1-2 onset consonants (valid clusters)
    for cl in sorted(ONSET_CLUSTERS, key=len, reverse=True):
        if before.endswith(cl):
            cut = len(before) - len(cl)
            return before[:cut] + "ˈ" + cl + after

    # Pull back digraph affricates tʃ / dʒ
    if before.endswith("tʃ") or before.endswith("dʒ"):
        cut = len(before) - 2
        return before[:cut] + "ˈ" + before[cut:] + after

    # Pull back single consonant (except ŋ which cannot start a syllable)
    if before[-1] not in IPA_VOWELS and before[-1] not in ("ŋ", "ː", "ˌ"):
        return before[:-1] + "ˈ" + before[-1] + after

    return s


def add_aspiration(s: str) -> str:
    """Add ʰ to stressed onset p/t/k (not after s, and not affricate tʃ)."""
    # At start of monosyllable or right after ˈ
    def repl(m):
        prefix = m.group(1)
        cons = m.group(2)
        nxt = m.group(3)
        if cons == "t" and nxt == "ʃ":
            return m.group(0)
        return f"{prefix}{cons}ʰ{nxt}"

    # After ˈ (stressed syllable onset)
    s = re.sub(r"(ˈ)([ptk])([^ʰʃs])", repl, s)
    # Monosyllable starting with p/t/k (if no ˈ present yet)
    if "ˈ" not in s:
        s = re.sub(r"^()([ptk])([^ʰʃs])", repl, s)
    return s


def detect_features(word: str, ipa: str) -> list[str]:
    """Detect all Modern SSB FeatureTag categories for a word."""
    feats = []
    plain = ipa.replace("ˈ", "").replace("ˌ", "").replace("ʰ", "")

    if "ɫ" in ipa:
        feats.append("dark-l")

    if "ʰ" in ipa:
        feats.append("aspiration")

    # Clusters: onset s-clusters, consonant clusters, or complex codas
    has_cluster = False
    for cl in ONSET_CLUSTERS:
        if plain.startswith(cl) or f"ˈ{cl}" in ipa.replace("ʰ", ""):
            has_cluster = True
            break
    if not has_cluster and re.search(r"(st|sp|sk|ts|ks|ps|nd|nt|kt|ft|ɫd|ɫt|ŋk|mp)$", plain):
        has_cluster = True
    if has_cluster:
        feats.append("clusters")

    # Pre-fortis clipping: vowel (or diphthong/long vowel) before voiceless obstruent coda
    if re.search(r"[aɑɒɔeɛəɜiɪoʊuʉʌ][ːjw]?(tʃ|[ptkfθsʃ])(s|t)?$", plain):
        feats.append("clipping")

    # TRAP /a/ (distinct from ɑː, ɑj, ɑw)
    if "a" in plain:
        feats.append("trap-a")

    # GOOSE /ʉw/
    if "ʉw" in plain:
        feats.append("goose-front")

    # THOUGHT-CURE /oː/
    if "oː" in plain:
        feats.append("thought-cure")

    # Schwa /ə/ (exclude əː NURSE and əw GOAT)
    schwa_check = plain.replace("əː", "").replace("əw", "")
    if "ə" in schwa_check:
        feats.append("schwa")

    # Weak forms
    if word in WEAK_FORM_WORDS:
        feats.append("weak-forms")

    # Glottal T: final /t/ after vowel/sonorant (not cluster) or pre-consonantal internal /t/
    if re.search(r"[aɑɒɔeɛəɜiɪoʊuʉʌːjwɫn]t$", plain) or re.search(r"t[bdfgklmnprsvwzðθʃʒ]", plain):
        feats.append("glottal-t")

    # Elision: ends in cluster prone to /t,d/ elision in connected speech
    if CODA_ELISION_RE.search(plain):
        feats.append("elision")

    # Fallback so every word has at least one category
    if not feats:
        feats.append("schwa")

    return feats


def build_speech_tab(word: str, ipa: str, feats: list[str]) -> str:
    """Generate clean, sight-readable Layer 1 Speech Tab notation for a word."""
    if word in WEAK_FORM_WORDS:
        return f"~{word}~"

    w = word

    # 1. Mark initial aspiration on p/t/k (avoid ph/th/ch/sh digraphs!)
    if "aspiration" in feats:
        ipa_onset = ipa.lstrip("ˈˌ")
        if ipa_onset.startswith("pʰ") and w.startswith("p") and not w.startswith("ph"):
            w = "pʰ" + w[1:]
        elif ipa_onset.startswith("tʰ") and w.startswith("t") and not w.startswith("th"):
            w = "tʰ" + w[1:]
        elif ipa_onset.startswith("kʰ"):
            if w.startswith("k") and not w.startswith("kn"):
                w = "kʰ" + w[1:]
            elif w.startswith("c") and not w.startswith(("ch", "ce", "ci", "cy")):
                w = "cʰ" + w[1:]

    # 2. Mark dark L (ɫ) on coda /l/
    if "dark-l" in feats:
        if w.endswith("ll"):
            w = w[:-2] + "ɫ"
        elif w.endswith("le") and len(w) > 3:
            w = w[:-2] + "~le~"
        elif w.endswith("l"):
            w = w[:-1] + "ɫ"
        elif re.search(r"l([dtkpsmnfvz])", w):
            w = re.sub(r"l([dtkpsmnfvz])", r"ɫ\1", w, count=1)

    # 3. Mark pre-fortis clipping (¦) at end of word when clipping is present
    if "clipping" in feats and not w.endswith("~"):
        w = w + "¦"

    # 4. Wrap in **...** for primary stress (for simple words; dim trailing unstressed -er/-le/-tion/-ment)
    if w.endswith("~le~"):
        stem = w[:-4]
        return f"**{stem}**~le~"
    for suf in ("tion", "sion", "ment", "ness", "able", "ible", "er", "ers"):
        if len(word) > len(suf) + 2 and word.endswith(suf) and "schwa" in feats:
            # Don't split if word already has ¦ inside suffix
            base = w[:-len(suf)] if not w.endswith("¦") else w[:-len(suf) - 1]
            tail = suf + ("¦" if w.endswith("¦") else "")
            if base:
                return f"**{base}**~{tail}~"

    return f"**{w}**"


def word_flags(word: str, ipa: str) -> dict:
    """Compute cross-word connected-speech metadata flags."""
    plain = ipa.replace("ˈ", "").replace("ˌ", "").replace("ʰ", "")
    flags = {}
    if word in WEAK_FORM_WORDS:
        flags["wf"] = True

    # Starts with vowel phoneme (for linking-r and liaison)
    if plain and plain[0] in IPA_VOWELS:
        flags["vStart"] = True

    # Ends in non-rhotic -r / -re / -rs? (no, -r/-re) or intrusive-r vowel
    if word.endswith(("r", "re")) and INTRUSIVE_R_END_RE.search(plain):
        flags["linkR"] = True
    elif word in ("idea", "area", "saw", "law", "draw", "raw", "media", "drama", "data", "extra", "sofa", "pizza", "china", "india", "africa", "america", "australia"):
        flags["linkR"] = True

    # Ends in glottalisable /t/
    if re.search(r"[aɑɒɔeɛəɜiɪoʊuʉʌːjwɫn]t$", plain):
        flags["tEnd"] = True

    # Ends in consonant cluster prone to /t,d/ elision
    if CODA_ELISION_RE.search(plain):
        flags["elide"] = True

    return flags


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. Load en_UK.txt
    uk = {}
    with open(f"{SCRATCH}\\en_UK.txt", encoding="utf-8") as f:
        for line in f:
            parts = line.strip().split("\t")
            if len(parts) == 2:
                w = parts[0].lower()
                # Take first UK pronunciation
                ipa = parts[1].split(",")[0].strip().strip("/")
                uk[w] = ipa

    # 2. Read OpenSubtitles frequency list
    ranked_words = []
    seen = set()

    # First pass: collect words from en_50k.txt
    with open(f"{SCRATCH}\\en_50k.txt", encoding="utf-8") as f:
        for line in f:
            parts = line.strip().split()
            if not parts:
                continue
            w = parts[0].lower()
            if w in seen or w in EXCLUDED_WORDS:
                continue
            if not re.fullmatch(r"[a-z]+('[a-z]+)?", w):
                continue
            if w in CURATED_IPA_OVERRIDES or w in uk:
                seen.add(w)
                ranked_words.append(w)
            if len(ranked_words) >= 5000:
                break

    # Ensure all curated override words are included (in case any high-value word wasn't in top 5000)
    for cw in CURATED_IPA_OVERRIDES:
        if cw not in seen and cw not in EXCLUDED_WORDS:
            seen.add(cw)
            ranked_words.append(cw)

    # 3. Build Top 1,000 full lexicon + Next 4,000 compact lookup
    top_words = []
    lookup_map = {}
    feat_counts = Counter()

    for idx, w in enumerate(ranked_words, start=1):
        if w in CURATED_IPA_OVERRIDES:
            ssb = CURATED_IPA_OVERRIDES[w]
        else:
            ssb = convert_uk_ipa_to_ssb(uk[w])

        feats = detect_features(w, ssb)
        tab = build_speech_tab(w, ssb, feats)
        flags = word_flags(w, ssb)

        if idx <= 1000:
            entry = {
                "w": w,
                "r": idx,
                "ipa": ssb,
                "tab": tab,
                "f": feats,
                **flags,
            }
            top_words.append(entry)
            for ft in feats:
                feat_counts[ft] += 1
        else:
            # Compact lookup entry for transcript auto-marking:
            # [ipa, tab, features, bitflags]
            # bitflags: 1=wf, 2=vStart, 4=linkR, 8=tEnd, 16=elide
            bits = (
                (1 if flags.get("wf") else 0)
                | (2 if flags.get("vStart") else 0)
                | (4 if flags.get("linkR") else 0)
                | (8 if flags.get("tEnd") else 0)
                | (16 if flags.get("elide") else 0)
            )
            lookup_map[w] = [ssb, tab, feats, bits]

    words_path = os.path.join(OUT_DIR, "ssbWords.json")
    lookup_path = os.path.join(OUT_DIR, "ssbLookup.json")

    with open(words_path, "w", encoding="utf-8") as f:
        json.dump(top_words, f, ensure_ascii=False, separators=(",", ":"))

    with open(lookup_path, "w", encoding="utf-8") as f:
        json.dump(lookup_map, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Wrote {len(top_words)} words to {words_path} ({os.path.getsize(words_path):,} bytes)")
    print(f"Wrote {len(lookup_map)} lookup entries to {lookup_path} ({os.path.getsize(lookup_path):,} bytes)")
    print("Feature distribution across Top 1,000:")
    for k, v in feat_counts.most_common():
        print(f"  {k:15s}: {v}")
    print("\nSample entries:")
    for sample_w in ["actually", "world", "people", "better", "quite", "thought", "school", "water", "little", "comfortable", "for", "last", "next", "food"]:
        match = next((x for x in top_words if x["w"] == sample_w), None)
        print(" ", match)


if __name__ == "__main__":
    main()
