import enUkUrl from '../../../scripts/data/en_UK.txt?url';
import customIpaUrl from '../../../scripts/data/custom-ipa.json?url';

export interface DictionaryEntry {
  word: string;
  variants: string[];
  source: 'custom' | 'en_UK' | 'fallback';
}

export interface DictionarySuggestion {
  word: string;
  variants: string[];
  clipCount: number;
}

export interface DictionaryIndex {
  entries: Map<string, DictionaryEntry>;
  words: string[];
}

// Compact fallback for high-frequency UK function words & contractions omitted by en_UK.txt
const CORE_UK_FALLBACK_IPA: Record<string, string> = {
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
  close: '/klˈəʊs/',
  fine: '/fˈaɪn/',
  finish: '/fˈɪnɪʃ/',
  house: '/hˈaʊs/',
  job: '/dʒˈɒb/',
  lead: '/lˈiːd/',
  live: '/lˈɪv/',
  minute: '/mˈɪnɪt/',
  mother: '/mˈʌðə/',
  nice: '/nˈaɪs/',
  number: '/nˈʌmbə/',
  path: '/pˈɑːθ/',
  perfect: '/pˈɜːfɪkt/',
  process: '/prˈəʊsɛs/',
  put: '/pˈʊt/',
  puts: '/pˈʊts/',
  putting: '/pˈʊtɪŋ/',
  quite: '/kwˈaɪt/',
  read: '/rˈiːd/',
  real: '/rˈiəl/',
  release: '/rɪlˈiːs/',
  research: '/rɪsˈɜːtʃ/',
  second: '/sˈɛkənd/',
  use: '/jˈuːz/',
  used: '/jˈuːzd/',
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
  "i'd": '/ˈaɪd/',
  "i'll": '/ˈaɪl/',
  "i'm": '/ˈaɪm/',
  "i've": '/ˈaɪv/',
  "isn't": '/ˈɪzənt/',
  "it's": '/ˈɪts/',
  "let's": '/lˈɛts/',
  "shouldn't": '/ʃˈʊdənt/',
  "that's": '/ðˈæts/',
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
  "what's": '/wˈɒts/',
  "where's": '/wˈeəz/',
  "who's": '/hˈuːz/',
  "won't": '/wˈəʊnt/',
  "wouldn't": '/wˈʊdənt/',
  "you'd": '/jˈuːd/',
  "you'll": '/jˈuːl/',
  "you're": '/jˈɔː/',
  "you've": '/jˈuːv/',
};

export function normalizeWordKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[’‘ʼ`]/g, "'")
    .replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/g, '')
    .replace(/^'+|'+$/g, '');
}

export function parseIpaVariants(rawField: string | string[]): string[] {
  const rawList = Array.isArray(rawField) ? rawField : rawField.split(',');
  const variants: string[] = [];
  for (const item of rawList) {
    const cleaned = item.trim().replace(/^\/+|\/+$/g, '').trim();
    if (!cleaned) continue;
    const formatted = `/${cleaned}/`;
    if (!variants.includes(formatted)) {
      variants.push(formatted);
    }
  }
  return variants;
}

export function buildDictionaryIndex(
  enUkText: string,
  customOverrides: Record<string, string | string[]> = {},
): DictionaryIndex {
  const entries = new Map<string, DictionaryEntry>();

  // 1. Lowest priority: fallback core words & contractions
  for (const [word, rawIpa] of Object.entries(CORE_UK_FALLBACK_IPA)) {
    const key = normalizeWordKey(word);
    const variants = parseIpaVariants(rawIpa);
    if (key && variants.length > 0) {
      entries.set(key, { word: key, variants, source: 'fallback' });
    }
  }

  // 2. Main dictionary: en_UK.txt (tab-delimited word\t/ipa/)
  const lines = enUkText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const tabIdx = line.indexOf('\t');
    if (tabIdx <= 0) continue;
    const key = normalizeWordKey(line.slice(0, tabIdx));
    if (!key) continue;
    const variants = parseIpaVariants(line.slice(tabIdx + 1));
    if (variants.length === 0) continue;

    const existing = entries.get(key);
    if (existing && existing.source === 'en_UK') {
      for (const v of variants) {
        if (!existing.variants.includes(v)) existing.variants.push(v);
      }
    } else {
      entries.set(key, { word: key, variants, source: 'en_UK' });
    }
  }

  // 3. Highest priority: custom-ipa.json overrides
  for (const [word, rawIpa] of Object.entries(customOverrides)) {
    const key = normalizeWordKey(word);
    const variants = parseIpaVariants(rawIpa);
    if (key && variants.length > 0) {
      entries.set(key, { word: key, variants, source: 'custom' });
    }
  }

  const words = Array.from(entries.keys()).sort();
  return { entries, words };
}

let cachedIndex: DictionaryIndex | null = null;
let loadPromise: Promise<DictionaryIndex> | null = null;

export function resetDictionaryCacheForTests(): void {
  cachedIndex = null;
  loadPromise = null;
}

export function setDictionaryDataForTests(
  enUkText: string,
  customOverrides: Record<string, string | string[]> = {},
): DictionaryIndex {
  const index = buildDictionaryIndex(enUkText, customOverrides);
  cachedIndex = index;
  loadPromise = Promise.resolve(index);
  return index;
}

async function fetchAndParseDictionary(): Promise<DictionaryIndex> {
  const [enUkRes, customRes] = await Promise.all([
    fetch(enUkUrl),
    fetch(customIpaUrl).catch(() => null),
  ]);

  if (!enUkRes.ok) {
    throw new Error(`Failed to load dictionary asset (${enUkRes.status})`);
  }

  const enUkText = await enUkRes.text();
  let customMap: Record<string, string | string[]> = {};
  if (customRes && customRes.ok) {
    try {
      const parsed = (await customRes.json()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        customMap = parsed as Record<string, string | string[]>;
      }
    } catch {
      customMap = {};
    }
  }

  cachedIndex = buildDictionaryIndex(enUkText, customMap);
  return cachedIndex;
}

export async function loadDictionary(): Promise<DictionaryIndex> {
  if (cachedIndex) return cachedIndex;
  if (!loadPromise) {
    loadPromise = fetchAndParseDictionary().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

function lookupWithInflections(
  index: DictionaryIndex,
  key: string,
): DictionaryEntry | null {
  const direct = index.entries.get(key);
  if (direct) return direct;

  const candidates: string[] = [];

  if (key.endsWith('ies') && key.length > 4) {
    candidates.push(`${key.slice(0, -3)}y`);
  }
  if (key.endsWith('es') && key.length > 3) {
    candidates.push(key.slice(0, -2), key.slice(0, -1));
  } else if (key.endsWith('s') && key.length > 2 && !key.endsWith('ss')) {
    candidates.push(key.slice(0, -1));
  }

  if (key.endsWith('ied') && key.length > 4) {
    candidates.push(`${key.slice(0, -3)}y`);
  }
  if (key.endsWith('ed') && key.length > 3) {
    const stem = key.slice(0, -2);
    candidates.push(stem, key.slice(0, -1));
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }

  if (key.endsWith('ing') && key.length > 4) {
    const stem = key.slice(0, -3);
    candidates.push(stem, `${stem}e`);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }

  for (const cand of candidates) {
    const hit = index.entries.get(cand);
    if (hit) return hit;
  }

  return null;
}

export function lookupWord(
  index: DictionaryIndex,
  rawWord: string,
): DictionaryEntry | null {
  const key = normalizeWordKey(rawWord);
  if (!key) return null;

  const hit = lookupWithInflections(index, key);
  if (hit) return hit;

  if (key.endsWith("'s") && key.length > 2) {
    const base = key.slice(0, -2);
    const baseHit = lookupWithInflections(index, base);
    if (baseHit) return baseHit;
  }

  return null;
}

export function searchSuggestions(
  index: DictionaryIndex,
  rawQuery: string,
  corpusCounts: Map<string, number>,
  limit = 15,
): DictionarySuggestion[] {
  const q = normalizeWordKey(rawQuery);
  if (!q) return [];

  const exactMatch = index.entries.get(q);
  const prefixCorpus: DictionarySuggestion[] = [];
  const prefixOther: DictionarySuggestion[] = [];

  for (const word of index.words) {
    if (word === q) continue;
    if (word.startsWith(q)) {
      const entry = index.entries.get(word)!;
      const clipCount = corpusCounts.get(word) ?? 0;
      const item: DictionarySuggestion = {
        word,
        variants: entry.variants,
        clipCount,
      };
      if (clipCount > 0) {
        prefixCorpus.push(item);
      } else if (prefixOther.length < limit * 2) {
        prefixOther.push(item);
      }
    }
  }

  prefixCorpus.sort(
    (a, b) =>
      b.clipCount - a.clipCount ||
      a.word.length - b.word.length ||
      a.word.localeCompare(b.word),
  );
  prefixOther.sort(
    (a, b) => a.word.length - b.word.length || a.word.localeCompare(b.word),
  );

  const results: DictionarySuggestion[] = [];
  if (exactMatch) {
    results.push({
      word: exactMatch.word,
      variants: exactMatch.variants,
      clipCount: corpusCounts.get(exactMatch.word) ?? 0,
    });
  }

  for (const item of prefixCorpus) {
    if (results.length >= limit) break;
    results.push(item);
  }
  for (const item of prefixOther) {
    if (results.length >= limit) break;
    results.push(item);
  }

  return results.slice(0, limit);
}

const TOKEN_FOR_IPA_REGEX = /[A-Za-z0-9]+(?:[’‘ʼ'-][A-Za-z0-9]+)*/g;

function stripIpaSlashes(ipa: string): string {
  return ipa.trim().replace(/^\/+|\/+$/g, '');
}

function lookupTokenIpa(index: DictionaryIndex, token: string): string {
  const direct = lookupWord(index, token);
  if (direct && direct.variants.length > 0) {
    return stripIpaSlashes(direct.variants[0]);
  }
  if (token.includes('-')) {
    const parts = token.split('-').map((part) => {
      const sub = lookupWord(index, part);
      return sub && sub.variants.length > 0 ? stripIpaSlashes(sub.variants[0]) : part;
    });
    return parts.join('-');
  }
  return token;
}

export function transcribeTextToIpa(index: DictionaryIndex, text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';

  const regex = new RegExp(TOKEN_FOR_IPA_REGEX.source, 'g');
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(trimmed)) !== null) {
    const start = match.index;
    const token = match[0];
    if (start > lastIdx) {
      out += trimmed.slice(lastIdx, start);
    }
    out += lookupTokenIpa(index, token);
    lastIdx = start + token.length;
  }

  if (lastIdx < trimmed.length) {
    out += trimmed.slice(lastIdx);
  }

  return `/${out}/`;
}
