import fs from 'node:fs';
import path from 'node:path';
import type { DictionaryLookupResult, PhonemeAnalysis } from './types.ts';

/**
 * Core British English (non-rhotic RP/SSB) words & standard contractions omitted by
 * open-dict-data/ipa-dict's en_UK.txt. Always lower priority than both custom-ipa.json
 * and en_UK.txt.
 */
const CORE_UK_FALLBACK_IPA: Record<string, string> = {
  // Core function & high-frequency words missing from en_UK.txt
  a: '/ə/',
  am: '/ˈæm/',
  are: '/ˈɑː/',
  as: '/ˈæz/',
  do: '/dˈuː/',
  does: '/dˈʌz/',
  have: '/hˈæv/',
  he: '/hˈiː/',
  no: '/nˈəʊ/',
  ok: '/əʊkˈeɪ/',
  okay: '/əʊkˈeɪ/',
  // Common UK content words & homographs missing from en_UK.txt
  bow: '/bˈaʊ/',
  close: '/klˈəʊs/',
  combat: '/kˈɒmbæt/',
  content: '/kˈɒntɛnt/',
  fine: '/fˈaɪn/',
  finish: '/fˈɪnɪʃ/',
  house: '/hˈaʊs/',
  impact: '/ˈɪmpækt/',
  job: '/dʒˈɒb/',
  lead: '/lˈiːd/',
  live: '/lˈɪv/',
  minute: '/mˈɪnɪt/',
  mother: '/mˈʌðə/',
  mouse: '/mˈaʊs/',
  nice: '/nˈaɪs/',
  number: '/nˈʌmbə/',
  object: '/ˈɒbdʒɛkt/',
  path: '/pˈɑːθ/',
  perfect: '/pˈɜːfɪkt/',
  present: '/prˈɛzənt/',
  process: '/prˈəʊsɛs/',
  project: '/prˈɒdʒɛkt/',
  put: '/pˈʊt/',
  puts: '/pˈʊts/',
  putting: '/pˈʊtɪŋ/',
  quite: '/kwˈaɪt/',
  read: '/rˈiːd/',
  real: '/rˈiəl/',
  record: '/rˈɛkɔːd/',
  release: '/rɪlˈiːs/',
  research: '/rɪsˈɜːtʃ/',
  row: '/rˈəʊ/',
  second: '/sˈɛkənd/',
  separate: '/sˈɛprət/',
  tear: '/tˈeə/',
  use: '/jˈuːz/',
  used: '/jˈuːzd/',
  wind: '/wˈɪnd/',
  // Standard British English contractions (en_UK.txt omits nearly all contractions)
  "ain't": '/ˈeɪnt/',
  "aren't": '/ˈɑːnt/',
  "can't": '/kˈɑːnt/',
  "couldn't": '/kˈʊdənt/',
  "didn't": '/dˈɪdənt/',
  "doesn't": '/dˈʌzənt/',
  "don't": '/dˈəʊnt/',
  "hadn't": '/hˈædənt/',
  "hasn't": '/hˈæzənt/',
  "haven't": '/hˈævənt/',
  "he'd": '/hˈiːd/',
  "he'll": '/hˈiːl/',
  "he's": '/hˈiːz/',
  "here's": '/hˈiəz/',
  "how's": '/hˈaʊz/',
  "i'd": '/ˈaɪd/',
  "i'll": '/ˈaɪl/',
  "i'm": '/ˈaɪm/',
  "i've": '/ˈaɪv/',
  "isn't": '/ˈɪzənt/',
  "it'd": '/ˈɪtəd/',
  "it'll": '/ˈɪtəl/',
  "it's": '/ˈɪts/',
  "let's": '/lˈɛts/',
  "mustn't": '/mˈʌsənt/',
  "shan't": '/ʃˈɑːnt/',
  "she'd": '/ʃˈiːd/',
  "she'll": '/ʃˈiːl/',
  "she's": '/ʃˈiːz/',
  "shouldn't": '/ʃˈʊdənt/',
  "that'll": '/ðˈætəl/',
  "that's": '/ðˈæts/',
  "there'll": '/ðˈeəl/',
  "there's": '/ðˈeəz/',
  "they'd": '/ðˈeɪd/',
  "they'll": '/ðˈeɪl/',
  "they're": '/ðˈeə/',
  "they've": '/ðˈeɪv/',
  "wasn't": '/wˈɒzənt/',
  "we'd": '/wˈiːd/',
  "we'll": '/wˈiːl/',
  "we're": '/wˈiə/',
  "we've": '/wˈiːv/',
  "weren't": '/wˈɜːnt/',
  "what's": '/wˈɒts/',
  "when's": '/wˈɛnz/',
  "where's": '/wˈeəz/',
  "who's": '/hˈuːz/',
  "why's": '/wˈaɪz/',
  "won't": '/wˈəʊnt/',
  "wouldn't": '/wˈʊdənt/',
  "you'd": '/jˈuːd/',
  "you'll": '/jˈuːl/',
  "you're": '/jˈɔː/',
  "you've": '/jˈuːv/',
};

// Multi-character IPA phonemes ordered longest-first for greedy tokenization.
const MULTI_CHAR_VOWELS = [
  'iː',
  'uː',
  'ɑː',
  'ɔː',
  'ɜː',
  'oː',
  'eː',
  'aː',
  'ɛː',
  'eɪ',
  'aɪ',
  'ɔɪ',
  'əʊ',
  'aʊ',
  'ɪə',
  'iə',
  'eə',
  'ɛə',
  'ʊə',
] as const;

const SINGLE_CHAR_VOWELS = new Set([
  'æ',
  'a',
  'ɑ',
  'ɒ',
  'ɔ',
  'ə',
  'ɛ',
  'ɜ',
  'ɪ',
  'i',
  'ʊ',
  'u',
  'ʌ',
  'ɐ',
  'e',
  'o',
]);

export const VOWEL_PHONEMES = new Set<string>([
  ...MULTI_CHAR_VOWELS,
  ...SINGLE_CHAR_VOWELS,
]);

const AFFRICATES = ['tʃ', 'dʒ'] as const;

const SYLLABIC_CONSONANTS = ['l̩', 'n̩', 'm̩'] as const;

const SINGLE_CHAR_CONSONANTS = new Set([
  'p',
  'b',
  't',
  'd',
  'k',
  'ɡ',
  'f',
  'v',
  'θ',
  'ð',
  's',
  'z',
  'ʃ',
  'ʒ',
  'h',
  'm',
  'n',
  'ŋ',
  'l',
  'ɫ',
  'r',
  'w',
  'j',
  'x',
  'ɬ',
]);

// Legal English 2- and 3-consonant syllable onsets for Maximal Onset Principle (MOP).
const LEGAL_3_ONSETS = new Set([
  'spl',
  'spr',
  'spj',
  'str',
  'stj',
  'skr',
  'skl',
  'skw',
  'skj',
]);

const LEGAL_2_ONSETS = new Set([
  'sp',
  'st',
  'sk',
  'sf',
  'sm',
  'sn',
  'sl',
  'sw',
  'sj',
  'pr',
  'pl',
  'pj',
  'tr',
  'tw',
  'tj',
  'kr',
  'kl',
  'kw',
  'kj',
  'br',
  'bl',
  'bj',
  'dr',
  'dw',
  'dj',
  'ɡr',
  'ɡl',
  'ɡw',
  'ɡj',
  'fr',
  'fl',
  'fj',
  'vj',
  'θr',
  'θw',
  'θj',
  'ʃr',
  'ʃw',
  'mj',
  'nj',
  'hj',
  'lj',
  'hw',
]);

export function isVowelPhoneme(p: string): boolean {
  return VOWEL_PHONEMES.has(p);
}

export function isConsonantPhoneme(p: string): boolean {
  return !VOWEL_PHONEMES.has(p) && p !== 'ˈ' && p !== 'ˌ';
}

export function isLegalEnglishOnset(consonants: readonly string[]): boolean {
  if (consonants.length === 0) return true;
  if (consonants.length === 1) return consonants[0] !== 'ŋ';
  if (consonants.length === 2) return LEGAL_2_ONSETS.has(consonants[0] + consonants[1]);
  if (consonants.length === 3) {
    return LEGAL_3_ONSETS.has(consonants[0] + consonants[1] + consonants[2]);
  }
  return false;
}

/**
 * Normalize raw token string for dictionary lookup:
 * - lowercase
 * - curly apostrophes (’ ‘ ʼ) -> '
 * - strip surrounding punctuation while preserving internal contractions & hyphens
 */
export function normalizeLookupToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘ʼ`]/g, "'")
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
    .replace(/^'+|'+$/g, '');
}

/**
 * Clean and normalize a single IPA pronunciation string:
 * - strip slashes & whitespace
 * - strip tie bars (͡ U+0361, ͜ U+035C)
 * - normalize rhotics (ɹ -> r) and ASCII g -> ɡ
 * - strip optional nasalization/palatalization diacritics that don't alter phoneme class
 */
export function normalizeIpaString(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .trim()
    .replace(/[\u0361\u035C]/g, '')
    .replace(/ɹ/g, 'r')
    .replace(/g/g, 'ɡ')
    .replace(/[ʲ̃]/g, '');
}

/**
 * Parse comma-separated IPA entries cleanly, handling both:
 * - `/ðə, ði/` (single slash pair containing comma-separated variants)
 * - `/ðə/, /ði/` (separate slash-wrapped variants)
 */
export function parseIpaVariants(rawField: string): string[] {
  const parts = rawField.split(',');
  const variants: string[] = [];
  for (const part of parts) {
    const cleaned = normalizeIpaString(part);
    if (cleaned.length > 0 && !variants.includes(cleaned)) {
      variants.push(cleaned);
    }
  }
  return variants;
}

interface RawPhonemeStream {
  /** Stream including stress markers ('ˈ', 'ˌ') and phoneme strings. */
  tokens: string[];
}

function tokenizeIpaStream(normalizedIpa: string): RawPhonemeStream {
  const tokens: string[] = [];
  let i = 0;
  while (i < normalizedIpa.length) {
    const ch = normalizedIpa[i];
    if (ch === 'ˈ' || ch === 'ˌ') {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '.' || ch === '-') {
      i += 1;
      continue;
    }

    // Check 2-char affricates
    const pair = normalizedIpa.slice(i, i + 2);
    if ((AFFRICATES as readonly string[]).includes(pair)) {
      tokens.push(pair);
      i += 2;
      continue;
    }

    // Check 2-char syllabic consonants (e.g. l̩)
    if ((SYLLABIC_CONSONANTS as readonly string[]).includes(pair)) {
      tokens.push(pair);
      i += 2;
      continue;
    }

    // Check 2-char long vowels / diphthongs
    if ((MULTI_CHAR_VOWELS as readonly string[]).includes(pair)) {
      tokens.push(pair);
      i += 2;
      continue;
    }

    // Single-char vowel or consonant
    if (SINGLE_CHAR_VOWELS.has(ch) || SINGLE_CHAR_CONSONANTS.has(ch)) {
      tokens.push(ch);
      i += 1;
      continue;
    }

    // Skip unrecognized diacritics/modifiers (e.g. stray ː, ̩)
    i += 1;
  }
  return { tokens };
}

/**
 * Analyze a normalized IPA string into phonemes, primary-stressed vowel positions,
 * and maximal onsets for each primary-stressed syllable.
 *
 * Handles BOTH stress conventions cleanly:
 * 1. en_UK.txt (eSpeak-style): ˈ immediately before the stressed vowel (e.g. /plˈætfɔːm/, /kəntɹˈəʊl/)
 * 2. Traditional IPA (custom-ipa.json): ˈ before the syllable onset (e.g. /ˈplætfɔːm/, /kənˈtɹəʊl/)
 */
export function analyzeIpa(normalizedIpa: string): PhonemeAnalysis {
  const { tokens } = tokenizeIpaStream(normalizedIpa);
  const phonemes: string[] = [];
  // Track which phoneme indices are immediately preceded by 'ˈ'
  const stressBeforePhoneme = new Set<number>();

  for (const tok of tokens) {
    if (tok === 'ˈ') {
      stressBeforePhoneme.add(phonemes.length);
    } else if (tok === 'ˌ') {
      // Secondary stress marker: ignore for primary stress
    } else {
      phonemes.push(tok);
    }
  }

  const primaryStressedVowelIndices: number[] = [];
  const primaryStressedOnsets = new Map<number, string[]>();

  for (const markPos of stressBeforePhoneme) {
    if (markPos >= phonemes.length) continue;

    if (isVowelPhoneme(phonemes[markPos])) {
      // Convention 1 (en_UK.txt): ˈ immediately precedes the stressed vowel.
      const vIdx = markPos;
      if (!primaryStressedVowelIndices.includes(vIdx)) {
        primaryStressedVowelIndices.push(vIdx);
      }
      // Walk backwards to previous vowel (or start) to collect candidate onset consonants
      const precedingCons: string[] = [];
      for (let k = vIdx - 1; k >= 0; k--) {
        if (isVowelPhoneme(phonemes[k])) break;
        precedingCons.unshift(phonemes[k]);
      }
      // Apply Maximal Onset Principle: longest suffix of precedingCons that is a legal English onset
      let onset: string[] = [];
      for (let start = 0; start < precedingCons.length; start++) {
        const candidate = precedingCons.slice(start);
        if (isLegalEnglishOnset(candidate)) {
          onset = candidate;
          break;
        }
      }
      primaryStressedOnsets.set(vIdx, onset);
    } else {
      // Convention 2 (traditional IPA): ˈ precedes the syllable onset consonants.
      const onset: string[] = [];
      let k = markPos;
      while (k < phonemes.length && !isVowelPhoneme(phonemes[k])) {
        onset.push(phonemes[k]);
        k++;
      }
      if (k < phonemes.length && isVowelPhoneme(phonemes[k])) {
        const vIdx = k;
        if (!primaryStressedVowelIndices.includes(vIdx)) {
          primaryStressedVowelIndices.push(vIdx);
        }
        primaryStressedOnsets.set(vIdx, onset);
      }
    }
  }

  const startsWithVowel = phonemes.length > 0 && isVowelPhoneme(phonemes[0]);
  const endsWithVowel = phonemes.length > 0 && isVowelPhoneme(phonemes[phonemes.length - 1]);

  return {
    ipa: normalizedIpa,
    phonemes,
    primaryStressedVowelIndices,
    primaryStressedOnsets,
    startsWithVowel,
    endsWithVowel,
  };
}

const SIBILANT_FINALS = new Set(['s', 'z', 'ʃ', 'ʒ', 'tʃ', 'dʒ']);
const VOICELESS_NON_SIBILANT_FINALS = new Set(['p', 't', 'k', 'f', 'θ']);
const VOICELESS_PAST_FINALS = new Set(['p', 'k', 'f', 'θ', 's', 'ʃ', 'tʃ']);

function appendSInflection(baseIpa: string, baseAnalysis: PhonemeAnalysis): string {
  const last = baseAnalysis.phonemes[baseAnalysis.phonemes.length - 1] ?? '';
  if (SIBILANT_FINALS.has(last)) return `${baseIpa}ɪz`;
  if (VOICELESS_NON_SIBILANT_FINALS.has(last)) return `${baseIpa}s`;
  return `${baseIpa}z`;
}

function appendEdInflection(baseIpa: string, baseAnalysis: PhonemeAnalysis): string {
  const last = baseAnalysis.phonemes[baseAnalysis.phonemes.length - 1] ?? '';
  if (last === 't' || last === 'd') return `${baseIpa}ɪd`;
  if (VOICELESS_PAST_FINALS.has(last)) return `${baseIpa}t`;
  return `${baseIpa}d`;
}

function appendIngInflection(baseWord: string, baseIpa: string, baseAnalysis: PhonemeAnalysis): string {
  const last = baseAnalysis.phonemes[baseAnalysis.phonemes.length - 1] ?? '';
  if (/(?:r|re)$/.test(baseWord) && isVowelPhoneme(last)) {
    return `${baseIpa}rɪŋ`;
  }
  return `${baseIpa}ɪŋ`;
}

export interface BritishIpaDictionaryOptions {
  enUkPath: string;
  customIpaPath: string;
  /** If true, create an empty {} custom-ipa.json when missing. Default true. */
  ensureCustomFile?: boolean;
}

export class BritishIpaDictionary {
  private readonly customMap = new Map<string, string[]>();
  private readonly enUkMap = new Map<string, string[]>();
  private readonly coreFallbackMap = new Map<string, string[]>();
  private readonly analysisCache = new Map<string, PhonemeAnalysis>();
  private readonly lookupCache = new Map<string, DictionaryLookupResult | null>();

  constructor(options: BritishIpaDictionaryOptions) {
    const { enUkPath, customIpaPath, ensureCustomFile = true } = options;

    // 1. Ensure & load custom-ipa.json override dictionary
    if (!fs.existsSync(customIpaPath)) {
      if (ensureCustomFile) {
        fs.mkdirSync(path.dirname(customIpaPath), { recursive: true });
        fs.writeFileSync(customIpaPath, '{}\n', 'utf8');
      }
    } else {
      const rawCustom = fs.readFileSync(customIpaPath, 'utf8').trim();
      if (rawCustom.length > 0) {
        const parsed = JSON.parse(rawCustom) as Record<string, string>;
        for (const [word, ipaRaw] of Object.entries(parsed)) {
          if (typeof ipaRaw !== 'string') continue;
          const key = normalizeLookupToken(word);
          const variants = parseIpaVariants(ipaRaw);
          if (key && variants.length > 0) {
            this.customMap.set(key, variants);
          }
        }
      }
    }

    // 2. Load primary British English dictionary (en_UK.txt)
    if (!fs.existsSync(enUkPath)) {
      throw new Error(
        `British English IPA dictionary not found at ${enUkPath}. Download en_UK.txt from open-dict-data/ipa-dict.`,
      );
    }
    const rawDict = fs.readFileSync(enUkPath, 'utf8');
    for (const line of rawDict.split(/\r?\n/)) {
      if (!line) continue;
      const tabIdx = line.indexOf('\t');
      if (tabIdx === -1) continue;
      const word = line.slice(0, tabIdx).trim().toLowerCase().replace(/[’‘ʼ`]/g, "'");
      const ipaField = line.slice(tabIdx + 1);
      if (!word || !ipaField) continue;
      const variants = parseIpaVariants(ipaField);
      if (variants.length > 0 && !this.enUkMap.has(word)) {
        this.enUkMap.set(word, variants);
      }
    }

    // 3. Populate built-in core British fallback (lowest priority)
    for (const [word, ipaRaw] of Object.entries(CORE_UK_FALLBACK_IPA)) {
      this.coreFallbackMap.set(word, parseIpaVariants(ipaRaw));
    }
  }

  get enUkSize(): number {
    return this.enUkMap.size;
  }

  get customSize(): number {
    return this.customMap.size;
  }

  private getAnalysis(ipa: string): PhonemeAnalysis {
    let cached = this.analysisCache.get(ipa);
    if (!cached) {
      cached = analyzeIpa(ipa);
      this.analysisCache.set(ipa, cached);
    }
    return cached;
  }

  private buildResult(
    word: string,
    variants: string[],
    source: DictionaryLookupResult['source'],
  ): DictionaryLookupResult {
    const primary = variants[0];
    return {
      word,
      variants,
      primary,
      analysis: this.getAnalysis(primary),
      source,
    };
  }

  private lookupDirect(key: string): DictionaryLookupResult | null {
    // Always check custom-ipa.json first
    const custom = this.customMap.get(key);
    if (custom) return this.buildResult(key, custom, 'custom');

    const enUk = this.enUkMap.get(key);
    if (enUk) return this.buildResult(key, enUk, 'en_UK');

    const core = this.coreFallbackMap.get(key);
    if (core) return this.buildResult(key, core, 'core_fallback');

    return null;
  }

  /**
   * Look up a word token (normalizes case, curly apostrophes, surrounding punctuation)
   * with priority: custom-ipa.json -> en_UK.txt -> core UK fallback -> inflection/compound fallback.
   */
  lookup(rawToken: string): DictionaryLookupResult | null {
    const key = normalizeLookupToken(rawToken);
    if (!key) return null;

    if (this.lookupCache.has(key)) {
      return this.lookupCache.get(key) ?? null;
    }

    const result = this.resolveWithFallbacks(key);
    this.lookupCache.set(key, result);
    return result;
  }

  private resolveWithFallbacks(key: string): DictionaryLookupResult | null {
    const direct = this.lookupDirect(key);
    if (direct) return direct;

    // 1. Possessive 's (e.g. name's, game's, world's, player's)
    if (key.endsWith("'s") && key.length > 2) {
      const baseKey = key.slice(0, -2);
      const base = this.lookupDirect(baseKey) ?? this.lookupInflectionSimple(baseKey);
      if (base) {
        const inflected = appendSInflection(base.primary, base.analysis);
        return this.buildResult(key, [inflected], 'inflection');
      }
    }

    // 2. Simple unindexed inflections (-s / -es / -ies / -ed / -d / -ied / -ing)
    const simpleInflection = this.lookupInflectionSimple(key);
    if (simpleInflection) return simpleInflection;

    // 3. Hyphenated compounds (e.g. mid-air, first-person, web-swinging, re-do)
    if (key.includes('-')) {
      const parts = key.split('-').filter(Boolean);
      if (parts.length >= 2) {
        const resolvedParts: DictionaryLookupResult[] = [];
        let allFound = true;
        for (const p of parts) {
          const found = this.lookupDirect(p) ?? this.lookupInflectionSimple(p);
          if (!found) {
            allFound = false;
            break;
          }
          resolvedParts.push(found);
        }
        if (allFound) {
          const combinedIpa = resolvedParts.map((r) => r.primary).join('');
          return this.buildResult(key, [combinedIpa], 'inflection');
        }
      }
    }

    return null;
  }

  private lookupInflectionSimple(key: string): DictionaryLookupResult | null {
    // Plural / 3rd-person -ies -> -y
    if (key.endsWith('ies') && key.length > 4) {
      const base = this.lookupDirect(`${key.slice(0, -3)}y`);
      if (base) {
        return this.buildResult(key, [appendSInflection(base.primary, base.analysis)], 'inflection');
      }
    }

    // Plural / 3rd-person -es
    if (key.endsWith('es') && key.length > 3) {
      const base = this.lookupDirect(key.slice(0, -2));
      if (base) {
        return this.buildResult(key, [appendSInflection(base.primary, base.analysis)], 'inflection');
      }
    }

    // Regular -s (exclude -ss)
    if (key.endsWith('s') && !key.endsWith('ss') && key.length > 2) {
      const base = this.lookupDirect(key.slice(0, -1));
      if (base) {
        return this.buildResult(key, [appendSInflection(base.primary, base.analysis)], 'inflection');
      }
    }

    // Regular -ied -> -y
    if (key.endsWith('ied') && key.length > 4) {
      const base = this.lookupDirect(`${key.slice(0, -3)}y`);
      if (base) {
        return this.buildResult(key, [appendEdInflection(base.primary, base.analysis)], 'inflection');
      }
    }

    // Regular -ed (direct stem, stem + e, or undoubled final consonant)
    if (key.endsWith('ed') && key.length > 3) {
      const stem = key.slice(0, -2);
      const candidates = [stem, `${stem}e`];
      if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        candidates.push(stem.slice(0, -1));
      }
      for (const cand of candidates) {
        const base = this.lookupDirect(cand);
        if (base) {
          return this.buildResult(
            key,
            [appendEdInflection(base.primary, base.analysis)],
            'inflection',
          );
        }
      }
    }

    // Regular -ing (direct stem, stem + e, or undoubled final consonant)
    if (key.endsWith('ing') && key.length > 4) {
      const stem = key.slice(0, -3);
      const candidates = [stem, `${stem}e`];
      if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        candidates.push(stem.slice(0, -1));
      }
      for (const cand of candidates) {
        const base = this.lookupDirect(cand);
        if (base) {
          return this.buildResult(
            key,
            [appendIngInflection(cand, base.primary, base.analysis)],
            'inflection',
          );
        }
      }
    }

    return null;
  }
}
