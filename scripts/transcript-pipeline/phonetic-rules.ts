import {
  BritishIpaDictionary,
  isConsonantPhoneme,
  isLegalEnglishOnset,
  isVowelPhoneme,
  normalizeLookupToken,
} from './ipa-dictionary.ts';
import type {
  DetectionResult,
  DeterministicFeature,
  FeatureMatches,
  PhonemeAnalysis,
  WordToken,
} from './types.ts';

export const WEAK_FORM_WORDS = new Set<string>([
  'to',
  'of',
  'for',
  'at',
  'from',
  'as',
  'than',
  'that',
  'and',
  'but',
  'or',
  'you',
  'can',
  'could',
  'should',
  'would',
  'have',
  'has',
  'had',
  'are',
  'were',
  'was',
  'a',
  'an',
  'the',
  'them',
  'us',
  'some',
]);

const GLOTTAL_T_COALESCE_NEXT = new Set<string>([
  'you',
  'your',
  'yours',
  'yourself',
  'yourselves',
]);

const GLOTTAL_T_INTERNAL_ONSET_NEXT = new Set<string>(['r', 'w', 'j']);

const TRICKY_PERSIAN_CODAS = [
  'skt',
  'kst',
  'sts',
  'pts',
  'kts',
  'ldz',
  'ndz',
  'fts',
  'sps',
  'sks',
  'nθs',
] as const;

const ASPIRATION_STOPS = new Set<string>(['p', 't', 'k']);
const ASPIRATION_SECOND_CONSONANTS = new Set<string>(['r', 'l', 'w', 'j']);
const ASPIRATION_EXCLUDED_WEAK_WORDS = new Set<string>(['to', 'can', 'could']);

const CLIPPING_LONG_VOWELS_DIPHTHONGS = new Set<string>([
  'iː',
  'uː',
  'ɑː',
  'ɔː',
  'ɜː',
  'eɪ',
  'aɪ',
  'ɔɪ',
  'əʊ',
  'aʊ',
]);

const CLIPPING_VOICELESS_CODAS = new Set<string>([
  'p',
  't',
  'k',
  'f',
  'θ',
  's',
  'ʃ',
  'tʃ',
]);

const TRAP_EXCLUDED_FUNCTION_WORDS = new Set<string>([
  'at',
  'and',
  'that',
  "that's",
  'as',
  'can',
  'have',
  'has',
  'had',
  'an',
  'am',
  'than',
]);

const GOOSE_EXCLUDED_FUNCTION_WORDS = new Set<string>([
  'you',
  'to',
  'do',
  'who',
  'into',
  "you'd",
  "you'll",
  "you've",
]);

const THOUGHT_EXCLUDED_FUNCTION_WORDS = new Set<string>([
  'for',
  'or',
  'your',
  "you're",
]);

const SHORT_LINKING_FUNCTION_WORDS = new Set<string>([
  ...WEAK_FORM_WORDS,
  'in',
  'on',
  'by',
  'with',
  'into',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
  'this',
  'these',
  'those',
]);

const PREPOSITION_LEAD_INS = new Set<string>([
  'in',
  'on',
  'at',
  'of',
  'to',
  'for',
  'from',
  'with',
  'into',
  'about',
]);

const WORD_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;
const CLAUSE_BREAK_PUNCT_REGEX = /[.,?!;:—–…\-]/;
const ANY_PUNCT_REGEX = /[.,?!;:—–…\-()\[\]"“”]/;

export function tokenizeText(text: string, dict: BritishIpaDictionary): WordToken[] {
  const rawMatches = [...text.matchAll(WORD_REGEX)];
  const tokens: WordToken[] = [];

  for (let i = 0; i < rawMatches.length; i++) {
    const match = rawMatches[i];
    const surface = match[0];
    const start = match.index ?? 0;
    const end = start + surface.length;
    const nextStart = i + 1 < rawMatches.length ? (rawMatches[i + 1].index ?? text.length) : text.length;
    const gap = text.slice(end, nextStart);

    const isLast = i === rawMatches.length - 1;
    const followedByClauseBreak = isLast || CLAUSE_BREAK_PUNCT_REGEX.test(gap);
    const followedByPunct = isLast || ANY_PUNCT_REGEX.test(gap);

    const normalized = normalizeLookupToken(surface);
    const isAlphabetic = /[a-z]/.test(normalized);
    const lookup = isAlphabetic ? dict.lookup(normalized) : null;

    tokens.push({
      index: i,
      surface,
      normalized,
      followedByPunct,
      followedByClauseBreak,
      lookup,
    });
  }

  return tokens;
}

function nextStartsWithVowel(nextToken: WordToken | undefined): boolean {
  if (!nextToken) return false;
  if (nextToken.lookup) return nextToken.lookup.analysis.startsWithVowel;
  return /^[aeiou]/.test(nextToken.normalized);
}

function hasDarkL(token: WordToken, nextToken: WordToken | undefined): boolean {
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;
  const { phonemes } = analysis;

  for (let k = 0; k < phonemes.length; k++) {
    const p = phonemes[k];
    if (p === 'l̩' || p === 'ɫ') return true;
    if (p !== 'l') continue;

    if (k < phonemes.length - 1) {
      // Coda /l/ before a consonant inside the word (e.g. build, worlds)
      if (isConsonantPhoneme(phonemes[k + 1])) {
        return true;
      }
      // Otherwise followed by a vowel inside the word (like, launch, actually) -> clear L
    } else {
      // Word-final /l/: links as clear L when immediately followed by a vowel-initial word with no pause
      if (nextToken && !token.followedByClauseBreak && nextStartsWithVowel(nextToken)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function hasGlottalT(token: WordToken, nextToken: WordToken | undefined): boolean {
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;
  const { phonemes } = analysis;

  for (let k = 1; k < phonemes.length; k++) {
    if (phonemes[k] !== 't') continue;

    // Must be preceded by a vowel, /n/, or /l/ (excludes after /s, f, k, p/, etc.)
    const prev = phonemes[k - 1];
    if (!isVowelPhoneme(prev) && prev !== 'n' && prev !== 'l') {
      continue;
    }

    if (k < phonemes.length - 1) {
      // Word-internal coda /t/ before a consonant (platform, football, fitness)
      const nextP = phonemes[k + 1];
      if (!isConsonantPhoneme(nextP)) continue;
      // Exclude onset clusters tr/tw/tj (control, between, country)
      if (GLOTTAL_T_INTERNAL_ONSET_NEXT.has(nextP)) continue;
      // Exclude word-final affricated -ts / -tz (it's, that's, gets, stats)
      if (k + 1 === phonemes.length - 1 && (nextP === 's' || nextP === 'z')) continue;
      return true;
    } else {
      // Word-final /t/
      if (!nextToken || token.followedByClauseBreak) {
        return true;
      }
      // Exclude coalescence before you/your/yours/yourself (let you, put you)
      if (GLOTTAL_T_COALESCE_NEXT.has(nextToken.normalized)) {
        continue;
      }
      // Exclude before vowel-initial next word (get up, not at all)
      if (nextStartsWithVowel(nextToken)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function isWeakForm(token: WordToken, nextToken: WordToken | undefined): boolean {
  if (!WEAK_FORM_WORDS.has(token.normalized)) return false;
  // Never at the end of a clause/sentence (before . ? ! , ; : or end of clip)
  if (token.followedByClauseBreak || !nextToken) return false;
  // Exclude 'the' and 'to' whenever the next word's IPA starts with a vowel phoneme
  if ((token.normalized === 'the' || token.normalized === 'to') && nextStartsWithVowel(nextToken)) {
    return false;
  }
  return true;
}

function classifyCluster(analysis: PhonemeAnalysis): { matched: boolean; isDense: boolean } {
  const { phonemes } = analysis;
  let maxConsRun = 0;
  let currentRun: string[] = [];
  let hasTrickyCoda = false;

  const flushRun = () => {
    if (currentRun.length > maxConsRun) {
      maxConsRun = currentRun.length;
    }
    if (currentRun.length >= 3) {
      const joined = currentRun.join('');
      for (const coda of TRICKY_PERSIAN_CODAS) {
        if (joined.includes(coda)) {
          hasTrickyCoda = true;
          break;
        }
      }
    }
    currentRun = [];
  };

  for (const p of phonemes) {
    // Syllabic consonants act as syllable nuclei, not consonant cluster members
    if (isConsonantPhoneme(p) && p !== 'l̩' && p !== 'n̩' && p !== 'm̩') {
      currentRun.push(p);
    } else {
      flushRun();
    }
  }
  flushRun();

  const isDense = maxConsRun >= 3 || hasTrickyCoda;
  if (isDense) {
    return { matched: true, isDense: true };
  }

  // Word-initial /s/ + stop (sp, st, sk)
  if (
    phonemes.length >= 2 &&
    phonemes[0] === 's' &&
    (phonemes[1] === 'p' || phonemes[1] === 't' || phonemes[1] === 'k')
  ) {
    return { matched: true, isDense: false };
  }

  return { matched: false, isDense: false };
}

function isLinkingRPair(token: WordToken, nextToken: WordToken | undefined): boolean {
  if (!nextToken) return false;
  // Never match across punctuation (comma, period, dash, etc.)
  if (token.followedByPunct) return false;
  // Word spelling must end in r or re
  if (!/(?:r|re)$/.test(token.normalized)) return false;

  const analysis = token.lookup?.analysis;
  const nextAnalysis = nextToken.lookup?.analysis;
  if (!analysis || !nextAnalysis) return false;

  // Non-rhotic UK IPA must NOT end in /r/ (and should end in a vowel)
  const lastPhoneme = analysis.phonemes[analysis.phonemes.length - 1];
  if (lastPhoneme === 'r' || !analysis.endsWithVowel) return false;

  // Next word's IPA must start with a vowel phoneme
  return nextAnalysis.startsWithVowel;
}

function hasAspiration(token: WordToken): boolean {
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;
  if (ASPIRATION_EXCLUDED_WEAK_WORDS.has(token.normalized) && !token.followedByClauseBreak) {
    return false;
  }

  for (const vIdx of analysis.primaryStressedVowelIndices) {
    const onset = analysis.primaryStressedOnsets.get(vIdx);
    if (!onset || onset.length === 0) continue;
    // Must begin directly with /p/, /t/, or /k/ (never preceded by /s/ in same onset)
    if (!ASPIRATION_STOPS.has(onset[0])) continue;
    if (onset.length === 1) return true;
    if (onset.length === 2 && ASPIRATION_SECOND_CONSONANTS.has(onset[1])) return true;
  }
  return false;
}

function hasClipping(token: WordToken): boolean {
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;
  const { phonemes, primaryStressedVowelIndices } = analysis;

  for (const vIdx of primaryStressedVowelIndices) {
    const vowel = phonemes[vIdx];
    if (!CLIPPING_LONG_VOWELS_DIPHTHONGS.has(vowel)) continue;

    const codaIdx = vIdx + 1;
    if (codaIdx >= phonemes.length) continue;

    const nextP = phonemes[codaIdx];
    if (!CLIPPING_VOICELESS_CODAS.has(nextP)) continue;

    // Check that nextP is in the coda of the stressed syllable (same syllable):
    // 1. Word-final consonant
    if (codaIdx === phonemes.length - 1) return true;

    // 2. Followed by consonants up to the end of the word (word-final cluster) or up to next vowel
    const followingCons: string[] = [];
    let k = codaIdx;
    while (k < phonemes.length && isConsonantPhoneme(phonemes[k])) {
      followingCons.push(phonemes[k]);
      k++;
    }
    // No vowel follows at all -> entire cluster is word-final coda
    if (k >= phonemes.length) return true;
    // Vowel follows -> nextP is in the coda iff the full consonant cluster is NOT a legal onset
    if (followingCons.length >= 2 && !isLegalEnglishOnset(followingCons)) {
      return true;
    }
  }
  return false;
}

function hasTrapA(token: WordToken): boolean {
  if (TRAP_EXCLUDED_FUNCTION_WORDS.has(token.normalized)) return false;
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;

  for (const vIdx of analysis.primaryStressedVowelIndices) {
    const v = analysis.phonemes[vIdx];
    if (v === 'æ' || v === 'a') return true;
  }
  return false;
}

function hasGooseFront(token: WordToken): boolean {
  if (GOOSE_EXCLUDED_FUNCTION_WORDS.has(token.normalized)) return false;
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;

  for (const vIdx of analysis.primaryStressedVowelIndices) {
    const v = analysis.phonemes[vIdx];
    if (v === 'uː') return true;
  }
  return false;
}

function hasThoughtCure(token: WordToken): boolean {
  if (THOUGHT_EXCLUDED_FUNCTION_WORDS.has(token.normalized)) return false;
  const analysis = token.lookup?.analysis;
  if (!analysis) return false;

  for (const vIdx of analysis.primaryStressedVowelIndices) {
    const v = analysis.phonemes[vIdx];
    if (v === 'ɔː' || v === 'ʊə' || v === 'oː') return true;
  }
  return false;
}

function addUniqueMatch(
  bucket: Map<DeterministicFeature, { list: string[]; seen: Set<string> }>,
  feat: DeterministicFeature,
  surface: string,
): void {
  let entry = bucket.get(feat);
  if (!entry) {
    entry = { list: [], seen: new Set<string>() };
    bucket.set(feat, entry);
  }
  const key = surface.toLowerCase().replace(/[’‘ʼ`]/g, "'");
  if (!entry.seen.has(key)) {
    entry.seen.add(key);
    entry.list.push(surface);
  }
}

export function detectPhoneticFeatures(
  text: string,
  dict: BritishIpaDictionary,
): { tokens: WordToken[]; detection: DetectionResult } {
  const tokens = tokenizeText(text, dict);
  const bucket = new Map<DeterministicFeature, { list: string[]; seen: Set<string> }>();
  const weakFormTokenIndices: number[] = [];
  const denseClusterWords: string[] = [];
  const denseSeen = new Set<string>();
  const unknownWords: string[] = [];
  let totalWordCount = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const nextTok = tokens[i + 1];

    if (/[a-z]/.test(tok.normalized)) {
      totalWordCount += 1;
      if (!tok.lookup) {
        unknownWords.push(tok.normalized);
      }
    }

    if (isWeakForm(tok, nextTok)) {
      addUniqueMatch(bucket, 'weak-forms', tok.surface);
      weakFormTokenIndices.push(i);
    }

    if (!tok.lookup) continue;

    if (hasDarkL(tok, nextTok)) {
      addUniqueMatch(bucket, 'dark-l', tok.surface);
    }
    if (hasGlottalT(tok, nextTok)) {
      addUniqueMatch(bucket, 'glottal-t', tok.surface);
    }
    const clusterInfo = classifyCluster(tok.lookup.analysis);
    if (clusterInfo.matched) {
      addUniqueMatch(bucket, 'clusters', tok.surface);
      if (clusterInfo.isDense && !denseSeen.has(tok.normalized)) {
        denseSeen.add(tok.normalized);
        denseClusterWords.push(tok.surface);
      }
    }
    if (isLinkingRPair(tok, nextTok)) {
      addUniqueMatch(bucket, 'linking-r', `${tok.surface} ${nextTok.surface}`);
    }
    if (hasAspiration(tok)) {
      addUniqueMatch(bucket, 'aspiration', tok.surface);
    }
    if (hasClipping(tok)) {
      addUniqueMatch(bucket, 'clipping', tok.surface);
    }
    if (hasTrapA(tok)) {
      addUniqueMatch(bucket, 'trap-a', tok.surface);
    }
    if (hasGooseFront(tok)) {
      addUniqueMatch(bucket, 'goose-front', tok.surface);
    }
    if (hasThoughtCure(tok)) {
      addUniqueMatch(bucket, 'thought-cure', tok.surface);
    }
  }

  const matches: FeatureMatches = {};
  for (const [feat, entry] of bucket.entries()) {
    if (entry.list.length > 0) {
      matches[feat] = entry.list;
    }
  }

  return {
    tokens,
    detection: {
      matches,
      weakFormTokenIndices,
      denseClusterWords,
      unknownWords,
      totalWordCount,
    },
  };
}

/**
 * Clean a surface word/phrase into triggerWord format: lowercase, no punctuation.
 */
export function formatTriggerWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘ʼ'`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Derive 1-3 automatic triggerWords (lowercase, no punctuation) for the selected primaryFeat.
 */
export function deriveTriggerWords(
  primaryFeat: DeterministicFeature,
  tokens: readonly WordToken[],
  detection: DetectionResult,
): string[] {
  const { matches, weakFormTokenIndices, denseClusterWords } = detection;

  if (primaryFeat === 'linking-r') {
    const pairs = matches['linking-r'] ?? [];
    const out: string[] = [];
    for (const pair of pairs) {
      const cleaned = formatTriggerWord(pair);
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
      if (out.length === 3) break;
    }
    return out;
  }

  if (primaryFeat === 'weak-forms') {
    const out: string[] = [];
    const coveredIndices = new Set<number>();

    const extractChunkAt = (idx: number): string | null => {
      const tok = tokens[idx];
      const next1 = tokens[idx + 1];
      if (!tok || !next1 || tok.followedByClauseBreak) return null;

      let startIdx = idx;
      let endIdx = idx + 1;

      // If weak form is an article preceded by a preposition with no clause break, include lead-in (e.g. "in the room")
      if (
        (tok.normalized === 'the' || tok.normalized === 'a' || tok.normalized === 'an') &&
        idx > 0 &&
        !tokens[idx - 1].followedByClauseBreak &&
        PREPOSITION_LEAD_INS.has(tokens[idx - 1].normalized) &&
        !coveredIndices.has(idx - 1)
      ) {
        startIdx = idx - 1;
      } else if (
        // If next word is also a short function word (e.g. "at a huge", "of the game"), extend to 3 words
        SHORT_LINKING_FUNCTION_WORDS.has(next1.normalized) &&
        !next1.followedByClauseBreak &&
        idx + 2 < tokens.length
      ) {
        endIdx = idx + 2;
      }

      const words: string[] = [];
      for (let k = startIdx; k <= endIdx; k++) {
        const cleaned = formatTriggerWord(tokens[k].surface);
        if (cleaned) words.push(cleaned);
      }
      if (words.length < 2) return null;

      for (let k = startIdx; k <= endIdx; k++) {
        coveredIndices.add(k);
      }
      return words.join(' ');
    };

    // Pass 1: Prefer non-overlapping chunks covering distinct weak-form tokens
    for (const idx of weakFormTokenIndices) {
      if (coveredIndices.has(idx)) continue;
      const chunk = extractChunkAt(idx);
      if (chunk && !out.includes(chunk)) {
        out.push(chunk);
        if (out.length === 3) break;
      }
    }

    // Pass 2: Fallback if all were covered by a single chunk and we still have room
    if (out.length === 0) {
      for (const idx of weakFormTokenIndices) {
        const chunk = extractChunkAt(idx);
        if (chunk && !out.includes(chunk)) {
          out.push(chunk);
          if (out.length === 3) break;
        }
      }
    }

    return out;
  }

  if (primaryFeat === 'clusters') {
    // Prioritize dense 3-consonant / Persian-coda clusters before simple st-/sp-/sk-
    const ordered = [...denseClusterWords, ...(matches.clusters ?? [])];
    const out: string[] = [];
    for (const w of ordered) {
      const cleaned = formatTriggerWord(w);
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
      if (out.length === 3) break;
    }
    return out;
  }

  const list = matches[primaryFeat] ?? [];
  const out: string[] = [];
  for (const w of list) {
    const cleaned = formatTriggerWord(w);
    if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    if (out.length === 3) break;
  }
  return out;
}
