import { lookupWord, normalizeWordKey, type DictionaryIndex } from '../dictionary/dictionaryService';
import type { FeatureMatches } from '../types/entities';
import type { FeatureTag } from '../types/taxonomy';
import { buildHighlightSpans } from './matchHighlighter';

export type SpeechTabMode = 'rhythm' | 'full' | 'plain';

export type InlineCueFeature = 'dark-l' | 'glottal-t' | 'aspiration' | 'clipping';

export const CUE_SYMBOL_BY_FEATURE: Record<InlineCueFeature, string> = {
  'dark-l': 'ɫ',
  'glottal-t': 'ʔ',
  aspiration: 'ʰ',
  clipping: '¦',
};

export const SPEECH_TAB_WEAK_FORMS = new Set<string>([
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

// Function words that should not receive content-word stress pills
const UNSTRESSED_FUNCTION_WORDS = new Set<string>([
  ...SPEECH_TAB_WEAK_FORMS,
  'i',
  'me',
  'my',
  'we',
  'our',
  'he',
  'him',
  'his',
  'she',
  'her',
  'it',
  'its',
  'they',
  'their',
  'your',
  'in',
  'on',
  'by',
  'with',
  'into',
  'is',
  'be',
  'am',
  'do',
  'does',
  'did',
  'if',
  'so',
  'then',
  'this',
  'these',
  'those',
  'which',
  'who',
  'whom',
  'whose',
  "i'm",
  "i've",
  "i'd",
  "i'll",
  "you're",
  "you've",
  "you'd",
  "you'll",
  "he's",
  "he'd",
  "he'll",
  "she's",
  "she'd",
  "she'll",
  "it's",
  "it'd",
  "it'll",
  "we're",
  "we've",
  "we'd",
  "we'll",
  "they're",
  "they've",
  "they'd",
  "they'll",
  "that's",
  "there's",
  "here's",
]);

const MULTI_CHAR_VOWELS = new Set([
  'iː', 'uː', 'ɑː', 'ɔː', 'ɜː', 'oː', 'eː', 'aː', 'ɛː',
  'eɪ', 'aɪ', 'ɔɪ', 'əʊ', 'aʊ', 'ɪə', 'iə', 'eə', 'ɛə', 'ʊə',
]);

const SINGLE_CHAR_VOWELS = new Set([
  'æ', 'a', 'ɑ', 'ɒ', 'ɔ', 'ə', 'ɛ', 'ɜ', 'ɪ', 'i', 'ʊ', 'u', 'ʌ', 'ɐ', 'e', 'o',
]);

const SYLLABIC = new Set(['l̩', 'n̩', 'm̩']);

const ORTHO_ONSETS = new Set([
  'th', 'sh', 'ch', 'ph', 'wh', 'qu', 'st', 'sp', 'sk',
  'tr', 'dr', 'pr', 'br', 'cr', 'gr', 'fr', 'pl', 'bl',
  'cl', 'gl', 'fl', 'sl', 'sm', 'sn', 'sw', 'tw',
]);

const WORD_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;
const CLAUSE_BREAK_PUNCT_REGEX = /[.,?!;:—–…\-]/;

export interface InlineCuePlacement {
  feature: InlineCueFeature;
  pos: number;
  symbol: string;
}

export interface StressSpan {
  kind: 'syllable' | 'word-fallback';
  start: number;
  end: number;
}

export interface SpeechTabWordToken {
  kind: 'word';
  surface: string;
  normalized: string;
  isWeakForm: boolean;
  isActiveMatch: boolean;
  stressSpan: StressSpan | null;
  cues: InlineCuePlacement[];
}

export interface SpeechTabSepToken {
  kind: 'sep';
  text: string;
  isActiveMatch: boolean;
}

export type SpeechTabSegment = SpeechTabWordToken | SpeechTabSepToken;

function ipaStartsWithVowel(ipa: string): boolean {
  const cleaned = ipa.trim().replace(/^\/+|\/+$/g, '').replace(/[ˈˌ]/g, '');
  if (!cleaned) return false;
  if (cleaned.length >= 2 && MULTI_CHAR_VOWELS.has(cleaned.slice(0, 2))) return true;
  return SINGLE_CHAR_VOWELS.has(cleaned[0]);
}

function analyzeIpaSyllables(rawIpa: string): {
  syllableCount: number;
  primaryStressedSyllable: number;
} {
  const norm = rawIpa
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[\u0361\u035C]/g, '')
    .replace(/[ .\-]/g, '');

  let syllableCount = 0;
  let primaryStressedSyllable = -1;
  let pendingPrimary = false;
  let i = 0;

  while (i < norm.length) {
    const ch = norm[i];
    if (ch === 'ˈ') {
      pendingPrimary = true;
      i += 1;
      continue;
    }
    if (ch === 'ˌ') {
      pendingPrimary = false;
      i += 1;
      continue;
    }
    const pair = norm.slice(i, i + 2);
    if (MULTI_CHAR_VOWELS.has(pair) || SYLLABIC.has(pair)) {
      if (pendingPrimary && primaryStressedSyllable === -1) {
        primaryStressedSyllable = syllableCount;
      }
      pendingPrimary = false;
      syllableCount += 1;
      i += 2;
      continue;
    }
    if (SINGLE_CHAR_VOWELS.has(ch)) {
      if (pendingPrimary && primaryStressedSyllable === -1) {
        primaryStressedSyllable = syllableCount;
      }
      pendingPrimary = false;
      syllableCount += 1;
      i += 1;
      continue;
    }
    i += 1;
  }

  if (syllableCount === 1 && primaryStressedSyllable === -1) {
    primaryStressedSyllable = 0;
  }

  return { syllableCount, primaryStressedSyllable };
}

function isVowelLetter(lower: string, idx: number): boolean {
  const ch = lower[idx];
  if (ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o' || ch === 'u') {
    return true;
  }
  if (ch === 'y') {
    if (idx === 0) return false;
    const next = lower[idx + 1];
    if (next && 'aeiou'.includes(next)) return false;
    return true;
  }
  return false;
}

export function splitOrthographicSyllables(word: string): Array<{ start: number; end: number }> {
  const lower = word.toLowerCase();
  const len = lower.length;
  if (len === 0) return [];

  const nuclei: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < len) {
    if (isVowelLetter(lower, i)) {
      const start = i;
      while (i < len && isVowelLetter(lower, i)) {
        i += 1;
      }
      nuclei.push({ start, end: i });
    } else {
      i += 1;
    }
  }

  // Drop silent trailing -e (unless word ends with consonant + le, e.g. "simple")
  if (nuclei.length >= 2) {
    const last = nuclei[nuclei.length - 1];
    const isFinalLoneE =
      last.start === len - 1 && last.end === len && lower[last.start] === 'e';
    const isConsonantLe =
      len >= 3 &&
      lower.endsWith('le') &&
      !isVowelLetter(lower, len - 3);
    if (isFinalLoneE && !isConsonantLe) {
      nuclei.pop();
    }
  }

  if (nuclei.length <= 1) {
    return [{ start: 0, end: len }];
  }

  const syllables: Array<{ start: number; end: number }> = [];
  let sylStart = 0;

  for (let k = 0; k < nuclei.length - 1; k += 1) {
    const curEnd = nuclei[k].end;
    const nextStart = nuclei[k + 1].start;
    const gap = nextStart - curEnd;

    let splitAt = curEnd;
    if (gap === 1) {
      splitAt = curEnd;
    } else if (gap >= 2) {
      const lastTwo = lower.slice(nextStart - 2, nextStart);
      if (gap === 2 && ORTHO_ONSETS.has(lastTwo)) {
        splitAt = curEnd;
      } else {
        splitAt = curEnd + 1;
      }
    }

    syllables.push({ start: sylStart, end: splitAt });
    sylStart = splitAt;
  }

  syllables.push({ start: sylStart, end: len });
  return syllables;
}

export function computeStressSpan(
  surface: string,
  normalized: string,
  index: DictionaryIndex | null,
): StressSpan | null {
  if (!/[a-z]/.test(normalized)) return null;
  if (UNSTRESSED_FUNCTION_WORDS.has(normalized)) return null;

  // Strip possessive 's for orthographic alignment
  const baseMatch = /^([A-Za-z]+)([’‘ʼ']s)?$/i.exec(surface);
  const alphaLen = baseMatch ? baseMatch[1].length : surface.length;
  const lookupStr = baseMatch ? baseMatch[1].toLowerCase() : normalized;

  if (!index) {
    return alphaLen >= 2
      ? { kind: 'word-fallback', start: 0, end: alphaLen }
      : null;
  }

  const entry = lookupWord(index, lookupStr);
  if (!entry || entry.variants.length === 0) {
    return alphaLen >= 2
      ? { kind: 'word-fallback', start: 0, end: alphaLen }
      : null;
  }

  const { syllableCount, primaryStressedSyllable } = analyzeIpaSyllables(entry.variants[0]);
  if (syllableCount <= 1) {
    return { kind: 'syllable', start: 0, end: alphaLen };
  }

  if (primaryStressedSyllable < 0 || !/^[A-Za-z]+$/.test(lookupStr)) {
    return { kind: 'word-fallback', start: 0, end: surface.length };
  }

  const orthoSyllables = splitOrthographicSyllables(surface.slice(0, alphaLen));
  if (
    orthoSyllables.length === syllableCount &&
    primaryStressedSyllable < orthoSyllables.length
  ) {
    const syl = orthoSyllables[primaryStressedSyllable];
    return { kind: 'syllable', start: syl.start, end: syl.end };
  }

  return { kind: 'word-fallback', start: 0, end: alphaLen };
}

function findCuePos(
  surface: string,
  feature: InlineCueFeature,
  stressSpan: StressSpan | null,
): number | null {
  const lower = surface.toLowerCase();

  if (feature === 'aspiration') {
    const searchFrom = stressSpan?.kind === 'syllable' ? stressSpan.start : 0;
    for (let i = searchFrom; i < lower.length; i += 1) {
      const ch = lower[i];
      if (i > 0 && lower[i - 1] === 's') continue;
      if (ch === 'p' || ch === 't' || ch === 'k') {
        return i + 1;
      }
      if (ch === 'c') {
        const next = lower[i + 1] ?? '';
        if ('aouklr'.includes(next)) return i + 1;
      }
    }
    return null;
  }

  if (feature === 'dark-l') {
    for (let i = lower.length - 1; i > 0; i -= 1) {
      if (lower[i] !== 'l') continue;
      const tail = lower.slice(i + 1);
      // Coda L: at end, before consonant, or before silent trailing -e
      if (tail === '' || tail === 'e' || !/^[aeiouy]/.test(tail)) {
        return i + 1;
      }
    }
    return null;
  }

  if (feature === 'glottal-t') {
    for (let i = lower.length - 1; i > 0; i -= 1) {
      if (lower[i] !== 't') continue;
      const tail = lower.slice(i + 1);
      if (tail === '' || tail === 'e' || !/^[aeiouy]/.test(tail)) {
        return i + 1;
      }
    }
    return null;
  }

  if (feature === 'clipping') {
    const from = stressSpan?.kind === 'syllable' ? stressSpan.start : 0;
    const to = stressSpan?.kind === 'syllable' ? stressSpan.end : lower.length;
    const sub = lower.slice(from, to);
    const m = /([aeiouy]+r?)(?=[ptkfs]|ch|sh|th|gh|$)/.exec(sub);
    if (m && m.index !== undefined) {
      return from + m.index + m[1].length;
    }
    const wholeM = /([aeiouy]+r?)(?=[ptkfs]|ch|sh|th|gh)/.exec(lower);
    if (wholeM && wholeM.index !== undefined) {
      return wholeM.index + wholeM[1].length;
    }
    return stressSpan ? stressSpan.end : lower.length;
  }

  return null;
}

function buildFeatureMatchSet(list: string[] | undefined): Set<string> {
  const set = new Set<string>();
  if (!list) return set;
  for (const item of list) {
    const key = normalizeWordKey(item);
    if (key) set.add(key);
  }
  return set;
}

export function buildSpeechTabSegments(params: {
  text: string;
  matches?: FeatureMatches;
  activeFeat: FeatureTag;
  mode: SpeechTabMode;
  dictIndex: DictionaryIndex | null;
}): SpeechTabSegment[] {
  const { text, matches = {}, activeFeat, mode, dictIndex } = params;
  if (!text) return [];

  const activeMatches = matches[activeFeat] ?? [];
  const spans = buildHighlightSpans(text, activeMatches);

  // Build flat character bitmap of active-feature highlights so tokens inherit active highlight accurately
  const activeCharMask = new Uint8Array(text.length);
  let cursor = 0;
  for (const sp of spans) {
    if (sp.highlighted) {
      activeCharMask.fill(1, cursor, cursor + sp.text.length);
    }
    cursor += sp.text.length;
  }

  const cueMatchSets: Record<InlineCueFeature, Set<string>> = {
    'dark-l': buildFeatureMatchSet(matches['dark-l']),
    'glottal-t': buildFeatureMatchSet(matches['glottal-t']),
    aspiration: buildFeatureMatchSet(matches.aspiration),
    clipping: buildFeatureMatchSet(matches.clipping),
  };
  const weakFormMatchSet = buildFeatureMatchSet(matches['weak-forms']);

  const rawMatches = [...text.matchAll(WORD_REGEX)];
  const parsedWords = rawMatches.map((m, idx) => {
    const surface = m[0];
    const start = m.index ?? 0;
    const end = start + surface.length;
    const nextStart =
      idx + 1 < rawMatches.length
        ? (rawMatches[idx + 1].index ?? text.length)
        : text.length;
    const gap = text.slice(end, nextStart);
    const isLast = idx === rawMatches.length - 1;
    const followedByClauseBreak = isLast || CLAUSE_BREAK_PUNCT_REGEX.test(gap);
    const normalized = normalizeWordKey(surface);

    return { surface, normalized, start, end, followedByClauseBreak };
  });

  const segments: SpeechTabSegment[] = [];
  let pos = 0;

  for (let i = 0; i < parsedWords.length; i += 1) {
    const w = parsedWords[i];
    const nextW = parsedWords[i + 1];

    if (w.start > pos) {
      let sepActive = false;
      for (let c = pos; c < w.start; c += 1) {
        if (activeCharMask[c] === 1) {
          sepActive = true;
          break;
        }
      }
      segments.push({
        kind: 'sep',
        text: text.slice(pos, w.start),
        isActiveMatch: sepActive,
      });
    }

    let isActiveMatch = false;
    for (let c = w.start; c < w.end; c += 1) {
      if (activeCharMask[c] === 1) {
        isActiveMatch = true;
        break;
      }
    }

    let isWeakForm = false;
    if (SPEECH_TAB_WEAK_FORMS.has(w.normalized)) {
      if (!w.followedByClauseBreak && nextW) {
        if (w.normalized === 'the' || w.normalized === 'to') {
          const nextEntry = dictIndex ? lookupWord(dictIndex, nextW.normalized) : null;
          const nextStartsVowel =
            nextEntry && nextEntry.variants.length > 0
              ? ipaStartsWithVowel(nextEntry.variants[0])
              : /^[aeiou]/i.test(nextW.normalized);
          isWeakForm = !nextStartsVowel;
        } else {
          isWeakForm = true;
        }
      }
    } else if (weakFormMatchSet.has(w.normalized) && !w.followedByClauseBreak) {
      isWeakForm = true;
    }

    const stressSpan = isWeakForm
      ? null
      : computeStressSpan(w.surface, w.normalized, dictIndex);

    const cues: InlineCuePlacement[] = [];
    if (mode === 'rhythm') {
      if (
        activeFeat === 'dark-l' ||
        activeFeat === 'glottal-t' ||
        activeFeat === 'aspiration' ||
        activeFeat === 'clipping'
      ) {
        if (cueMatchSets[activeFeat].has(w.normalized) || isActiveMatch) {
          const cuePos = findCuePos(w.surface, activeFeat, stressSpan);
          if (cuePos !== null) {
            cues.push({
              feature: activeFeat,
              pos: cuePos,
              symbol: CUE_SYMBOL_BY_FEATURE[activeFeat],
            });
          }
        }
      }
    } else if (mode === 'full') {
      const cueFeatures: InlineCueFeature[] = [
        'aspiration',
        'clipping',
        'dark-l',
        'glottal-t',
      ];
      for (const feat of cueFeatures) {
        if (cueMatchSets[feat].has(w.normalized)) {
          const cuePos = findCuePos(w.surface, feat, stressSpan);
          if (cuePos !== null) {
            cues.push({
              feature: feat,
              pos: cuePos,
              symbol: CUE_SYMBOL_BY_FEATURE[feat],
            });
          }
        }
      }
      cues.sort((a, b) => a.pos - b.pos);
    }

    segments.push({
      kind: 'word',
      surface: w.surface,
      normalized: w.normalized,
      isWeakForm,
      isActiveMatch,
      stressSpan,
      cues,
    });

    pos = w.end;
  }

  if (pos < text.length) {
    segments.push({
      kind: 'sep',
      text: text.slice(pos),
      isActiveMatch: false,
    });
  }

  return segments;
}
