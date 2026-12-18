import type { FeatureTag } from '../types/taxonomy';
import { normalizeWordKey } from './dictionaryService';

export interface SsbSymbolNote {
  symbol: string;
  note: string;
}

export interface DetectedWordFeature {
  feature: FeatureTag;
  label: string;
  cue: string;
}

export interface WordSsbBreakdown {
  symbolNotes: SsbSymbolNote[];
  features: DetectedWordFeature[];
  weakFormNote?: string;
}

const MULTI_CHAR_VOWELS = new Set([
  'iː', 'uː', 'ɑː', 'ɔː', 'ɜː', 'oː', 'eː', 'aː', 'ɛː',
  'eɪ', 'aɪ', 'ɔɪ', 'əʊ', 'aʊ', 'ɪə', 'iə', 'eə', 'ɛə', 'ʊə',
]);

const SINGLE_CHAR_VOWELS = new Set([
  'æ', 'a', 'ɑ', 'ɒ', 'ɔ', 'ə', 'ɛ', 'ɜ', 'ɪ', 'i', 'ʊ', 'u', 'ʌ', 'ɐ', 'e', 'o',
]);

const AFFRICATES = new Set(['tʃ', 'dʒ']);
const SYLLABIC = new Set(['l̩', 'n̩', 'm̩']);

const CONSONANTS = new Set([
  'p', 'b', 't', 'd', 'k', 'ɡ', 'f', 'v', 'θ', 'ð', 's', 'z',
  'ʃ', 'ʒ', 'h', 'm', 'n', 'ŋ', 'l', 'ɫ', 'r', 'w', 'j', 'x', 'ɬ',
]);

const LEGAL_3_ONSETS = new Set([
  'spl', 'spr', 'spj', 'str', 'stj', 'skr', 'skl', 'skw', 'skj',
]);

const LEGAL_2_ONSETS = new Set([
  'sp', 'st', 'sk', 'sf', 'sm', 'sn', 'sl', 'sw', 'sj',
  'pr', 'pl', 'pj', 'tr', 'tw', 'tj', 'kr', 'kl', 'kw', 'kj',
  'br', 'bl', 'bj', 'dr', 'dw', 'dj', 'ɡr', 'ɡl', 'ɡw', 'ɡj',
  'fr', 'fl', 'fj', 'vj', 'θr', 'θw', 'θj', 'ʃr', 'ʃw',
  'mj', 'nj', 'hj', 'lj', 'hw',
]);

const WEAK_FORM_NOTES: Record<string, string> = {
  the: 'Weak /ðə/ before consonants ("the man"); prevocalic /ði/ before vowels ("the apple"); strong /ðiː/ only for emphasis.',
  to: 'Weak /tə/ before consonants ("to go"); /tu/ or /tʊ/ before vowels; strong /tuː/ only when stressed or clause-final.',
  for: 'Weak /fə/ before consonants ("for me"); Linking R /fər/ before vowels ("for a"); strong /fɔː/ when stressed.',
  of: 'Weak /əv/ in rapid speech (or /ə/ before consonants); strong /ɒv/ only when stranded or stressed.',
  at: 'Weak /ət/ in phrases ("at home"); strong /æt/ (TRAP /a/) only when contrasted or final.',
  from: 'Weak /frəm/ in unstressed slots; strong /frɒm/ only when stressed or clause-final.',
  as: 'Weak /əz/ in comparisons ("as good as"); strong /æz/ only when stressed.',
  than: 'Weak /ðən/ inside comparisons ("better than"); strong /ðæn/ is rare.',
  that: 'Weak /ðət/ as a conjunction/relative ("know that"); strong /ðæt/ as a demonstrative ("that one").',
  and: 'Weak /ənd/ or /ən/ ("fish and chips"); strong /ænd/ only when emphasized.',
  but: 'Weak /bət/ at the start of clauses; strong /bʌt/ only when emphasized.',
  or: 'Weak /ə/ before consonants ("tea or coffee"); Linking R /ər/ before vowels ("or else"); strong /ɔː/ only when stressed.',
  you: 'Weak /jə/ or /ju/ in running speech ("do you know"); strong /juː/ only when contrasted or clause-final.',
  can: 'Weak /kən/ before verbs ("I can go"); strong /kæn/ when stressed, negative ("can’t" /kɑːnt/), or clause-final.',
  could: 'Weak /kəd/ in fluid speech; strong /kʊd/ when stressed or clause-final.',
  should: 'Weak /ʃəd/ before verbs; strong /ʃʊd/ when stressed or clause-final.',
  would: 'Weak /wəd/ before verbs; strong /wʊd/ when stressed or clause-final.',
  have: 'Weak /əv/ or /həv/ as auxiliary ("would have"); strong /hæv/ as main possession verb.',
  has: 'Weak /əz/ or /həz/ as auxiliary; strong /hæz/ as main verb or stressed.',
  had: 'Weak /əd/ or /həd/ as auxiliary; strong /hæd/ as main verb or stressed.',
  are: 'Weak /ə/ before consonants, Linking R /ər/ before vowels; strong /ɑː/ when stressed or final.',
  were: 'Weak /wə/ before consonants, /wər/ before vowels; strong /wɜː/ when stressed or final.',
  was: 'Weak /wəz/ in running speech; strong /wɒz/ when emphasized or final.',
  a: 'Weak /ə/ before consonant sounds; use "an" /ən/ before vowel sounds; strong /eɪ/ only for emphasis.',
  an: 'Weak /ən/ before vowel sounds; strong /æn/ only when emphasized.',
  them: 'Weak /ðəm/ (or /əm/) as unstressed object; strong /ðɛm/ when contrasted.',
  us: 'Weak /əs/ as unstressed object; strong /ʌs/ when contrasted.',
  some: 'Weak /səm/ for unspecified quantity ("some tea"); strong /sʌm/ for "certain" or emphasized.',
};

const ASPIRATION_STOPS = new Set(['p', 't', 'k']);
const ASPIRATION_SECOND = new Set(['r', 'l', 'w', 'j']);
const CLIPPING_VOWELS = new Set(['iː', 'uː', 'ɑː', 'ɔː', 'ɜː', 'eɪ', 'aɪ', 'ɔɪ', 'əʊ', 'aʊ']);
const VOICELESS_CODAS = new Set(['p', 't', 'k', 'f', 'θ', 's', 'ʃ', 'tʃ']);

function isVowel(p: string): boolean {
  return SINGLE_CHAR_VOWELS.has(p) || MULTI_CHAR_VOWELS.has(p);
}

function isConsonant(p: string): boolean {
  return !isVowel(p) && p !== 'ˈ' && p !== 'ˌ';
}

function isLegalOnset(cons: string[]): boolean {
  if (cons.length === 0) return true;
  if (cons.length === 1) return cons[0] !== 'ŋ';
  if (cons.length === 2) return LEGAL_2_ONSETS.has(cons[0] + cons[1]);
  if (cons.length === 3) return LEGAL_3_ONSETS.has(cons[0] + cons[1] + cons[2]);
  return false;
}

function parsePhonemes(rawIpa: string): {
  phonemes: string[];
  stressedVowels: number[];
  stressedOnsets: Map<number, string[]>;
} {
  const norm = rawIpa
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[\u0361\u035C]/g, '')
    .replace(/ɹ/g, 'r')
    .replace(/g/g, 'ɡ')
    .replace(/[ʲ̃]/g, '');

  const stream: string[] = [];
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === 'ˈ' || ch === 'ˌ') {
      stream.push(ch);
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '.' || ch === '-') {
      i += 1;
      continue;
    }
    const pair = norm.slice(i, i + 2);
    if (AFFRICATES.has(pair) || SYLLABIC.has(pair) || MULTI_CHAR_VOWELS.has(pair)) {
      stream.push(pair);
      i += 2;
      continue;
    }
    if (SINGLE_CHAR_VOWELS.has(ch) || CONSONANTS.has(ch)) {
      stream.push(ch);
      i += 1;
      continue;
    }
    i += 1;
  }

  const phonemes: string[] = [];
  const stressMarks = new Set<number>();
  for (const tok of stream) {
    if (tok === 'ˈ') stressMarks.add(phonemes.length);
    else if (tok !== 'ˌ') phonemes.push(tok);
  }

  const stressedVowels: number[] = [];
  const stressedOnsets = new Map<number, string[]>();

  for (const pos of stressMarks) {
    if (pos >= phonemes.length) continue;
    if (isVowel(phonemes[pos])) {
      if (!stressedVowels.includes(pos)) stressedVowels.push(pos);
      const preceding: string[] = [];
      for (let k = pos - 1; k >= 0; k -= 1) {
        if (isVowel(phonemes[k])) break;
        preceding.unshift(phonemes[k]);
      }
      let onset: string[] = [];
      for (let s = 0; s < preceding.length; s += 1) {
        const cand = preceding.slice(s);
        if (isLegalOnset(cand)) {
          onset = cand;
          break;
        }
      }
      stressedOnsets.set(pos, onset);
    } else {
      const onset: string[] = [];
      let k = pos;
      while (k < phonemes.length && !isVowel(phonemes[k])) {
        onset.push(phonemes[k]);
        k += 1;
      }
      if (k < phonemes.length && isVowel(phonemes[k])) {
        if (!stressedVowels.includes(k)) stressedVowels.push(k);
        stressedOnsets.set(k, onset);
      }
    }
  }

  // Monosyllabic fallback if dictionary omitted ˈ
  if (stressedVowels.length === 0) {
    const vowelIndices = phonemes
      .map((p, idx) => (isVowel(p) ? idx : -1))
      .filter((idx) => idx >= 0);
    if (vowelIndices.length === 1) {
      const vIdx = vowelIndices[0];
      stressedVowels.push(vIdx);
      stressedOnsets.set(vIdx, phonemes.slice(0, vIdx).filter(isConsonant));
    }
  }

  return { phonemes, stressedVowels, stressedOnsets };
}

export function analyzeWordForModernSsb(
  word: string,
  variants: string[],
): WordSsbBreakdown {
  const key = normalizeWordKey(word);
  const primaryIpa = variants[0] ?? '';
  const { phonemes, stressedVowels, stressedOnsets } = parsePhonemes(primaryIpa);

  const symbolNotes: SsbSymbolNote[] = [];
  const hasStressedAe = stressedVowels.some((i) => phonemes[i] === 'æ');
  const hasStressedU = stressedVowels.some((i) => phonemes[i] === 'uː');
  const hasCure = phonemes.includes('ʊə');
  const hasTurnedA = primaryIpa.includes('ɐ');

  if (hasStressedAe) {
    symbolNotes.push({
      symbol: 'æ → /a/',
      note: 'Target accent uses open front /a/ (TRAP) — wider jaw than Persian /ɛ/.',
    });
  }
  if (hasStressedU) {
    symbolNotes.push({
      symbol: 'uː → /ʉw/',
      note: 'Target accent fronts GOOSE to /ʉw/ with relaxed, lightly rounded lips.',
    });
  }
  if (hasCure) {
    symbolNotes.push({
      symbol: 'ʊə → /oː/',
      note: 'Usually merged to a single /oː/ (THOUGHT/CURE) in the target accent.',
    });
  }
  if (hasTurnedA) {
    symbolNotes.push({
      symbol: 'ɐ → /ə/',
      note: 'Unstressed schwa /ə/ — keep this syllable ultra-light and central.',
    });
  }

  const lastPhoneme = phonemes[phonemes.length - 1];
  if (/(?:r|re)$/.test(key) && lastPhoneme && lastPhoneme !== 'r' && isVowel(lastPhoneme)) {
    symbolNotes.push({
      symbol: 'Final -r',
      note: 'Silent at rest (non-rhotic); becomes Linking R /ɹ/ before a vowel-initial word.',
    });
  }

  const features: DetectedWordFeature[] = [];
  const pushFeature = (feature: FeatureTag, label: string, cue: string) => {
    if (!features.some((f) => f.feature === feature)) {
      features.push({ feature, label, cue });
    }
  };

  // Weak-form function word check
  const weakFormNote = WEAK_FORM_NOTES[key];
  if (weakFormNote) {
    pushFeature(
      'weak-forms',
      'Weak Form',
      'Reduce to unstressed /ə/ or /ɪ/ in connected speech unless emphasized.',
    );
  }

  // Dark L
  for (let k = 0; k < phonemes.length; k += 1) {
    const p = phonemes[k];
    if (p === 'l̩' || p === 'ɫ') {
      pushFeature(
        'dark-l',
        'Dark L (ɫ)',
        'Retract tongue dorsum toward /ʊ/ on coda /l/ instead of Persian bright /l/.',
      );
      break;
    }
    if (p === 'l' && (k === phonemes.length - 1 || isConsonant(phonemes[k + 1]))) {
      pushFeature(
        'dark-l',
        'Dark L (ɫ)',
        'Keep coda /l/ dark with raised tongue back (links clear only before a vowel).',
      );
      break;
    }
  }

  // TRAP /a/
  if (hasStressedAe || stressedVowels.some((i) => phonemes[i] === 'a')) {
    pushFeature(
      'trap-a',
      'TRAP /a/',
      'Open front-low /a/; drop the jaw so it stays distinct from DRESS /ɛ/.',
    );
  }

  // GOOSE /ʉw/
  if (hasStressedU) {
    pushFeature(
      'goose-front',
      'GOOSE /ʉw/',
      'Front the tongue forward without heavy Persian lip rounding.',
    );
  }

  // THOUGHT-CURE /oː/
  if (stressedVowels.some((i) => ['ɔː', 'ʊə', 'oː'].includes(phonemes[i]))) {
    pushFeature(
      'thought-cure',
      'THOUGHT-CURE /oː/',
      'Steady tense /oː/ monophthong with zero trailing /r/.',
    );
  }

  // Aspiration
  for (const vIdx of stressedVowels) {
    const onset = stressedOnsets.get(vIdx) ?? [];
    if (
      onset.length > 0 &&
      ASPIRATION_STOPS.has(onset[0]) &&
      (onset.length === 1 || (onset.length === 2 && ASPIRATION_SECOND.has(onset[1])))
    ) {
      pushFeature(
        'aspiration',
        'Aspiration',
        `Crisp breath puff on stressed /${onset[0]}/ before the vowel.`,
      );
      break;
    }
  }

  // Pre-fortis Clipping
  for (const vIdx of stressedVowels) {
    if (!CLIPPING_VOWELS.has(phonemes[vIdx])) continue;
    const codaIdx = vIdx + 1;
    if (codaIdx >= phonemes.length) continue;
    if (!VOICELESS_CODAS.has(phonemes[codaIdx])) continue;

    let k = codaIdx;
    const cons: string[] = [];
    while (k < phonemes.length && isConsonant(phonemes[k])) {
      cons.push(phonemes[k]);
      k += 1;
    }
    if (k >= phonemes.length || (cons.length >= 2 && !isLegalOnset(cons))) {
      pushFeature(
        'clipping',
        'Pre-fortis Clipping',
        'Cut the stressed vowel short before the voiceless coda consonant.',
      );
      break;
    }
  }

  // Clusters (3+ consonants or word-initial /sp, st, sk/)
  let maxRun = 0;
  let run = 0;
  for (const p of phonemes) {
    if (isConsonant(p) && !SYLLABIC.has(p)) {
      run += 1;
      if (run > maxRun) maxRun = run;
    } else {
      run = 0;
    }
  }
  const hasInitialSCluster =
    phonemes.length >= 2 &&
    phonemes[0] === 's' &&
    (phonemes[1] === 'p' || phonemes[1] === 't' || phonemes[1] === 'k');
  if (maxRun >= 3 || hasInitialSCluster) {
    pushFeature(
      'clusters',
      'Consonant Cluster',
      'Zero epenthetic /e/ — connect every consonant cleanly without inserting a vowel.',
    );
  }

  // Final T / Glottal Candidate
  for (let k = 1; k < phonemes.length; k += 1) {
    if (phonemes[k] !== 't') continue;
    const prev = phonemes[k - 1];
    if (!isVowel(prev) && prev !== 'n' && prev !== 'l') continue;
    if (k === phonemes.length - 1) {
      pushFeature(
        'glottal-t',
        'Final T / Glottal Candidate',
        'Glottalise [ʔ] before consonants or pauses; release softly before a vowel.',
      );
      break;
    }
    const next = phonemes[k + 1];
    if (
      isConsonant(next) &&
      next !== 'r' &&
      next !== 'w' &&
      next !== 'j' &&
      !(k + 1 === phonemes.length - 1 && (next === 's' || next === 'z'))
    ) {
      pushFeature(
        'glottal-t',
        'Final T / Glottal Candidate',
        'Word-internal coda /t/ before a consonant can be cleanly glottalised [ʔ].',
      );
      break;
    }
  }

  return {
    symbolNotes,
    features,
    weakFormNote,
  };
}
