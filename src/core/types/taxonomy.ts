export const CORE_FEATURES = [
  'dark-l',
  'glottal-t',
  'weak-forms',
  'clusters',
  'linking-r',
  'clipping',
  'aspiration',
  'trap-a',
  'goose-front',
  'thought-cure',
] as const;

export type CoreFeature = (typeof CORE_FEATURES)[number];

export const FEATURE_TAGS = [
  ...CORE_FEATURES,
  'schwa',
  'elision',
  'fall-rise',
  'stress-shift',
] as const;

export type FeatureTag = (typeof FEATURE_TAGS)[number];

export type PracticeMode = 'drill' | 'live';

export interface FeatureMeta {
  id: FeatureTag;
  label: string;
  shortHint: string;
  tip: string;
}

export const FEATURE_META: Record<FeatureTag, FeatureMeta> = {
  'dark-l': {
    id: 'dark-l',
    label: 'Dark L (ɫ)',
    shortHint: 'Retracted tongue dorsum on coda /l/',
    tip: 'Pull the back of your tongue up like /ʊ/ on coda /l/ — avoid the bright Persian front /l/.',
  },
  'glottal-t': {
    id: 'glottal-t',
    label: 'Glottal T (ʔ)',
    shortHint: 'Pre-consonantal / final glottalised /t/',
    tip: 'Close your glottis cleanly instead of releasing a crisp dental /t/ before consonants or pauses.',
  },
  'weak-forms': {
    id: 'weak-forms',
    label: 'Weak Forms',
    shortHint: 'Reduced function words: can, to, for, of',
    tip: 'Compress unstressed function words to /ə/ or /ɪ/ — Persian tends to give every word full vowel weight.',
  },
  clusters: {
    id: 'clusters',
    label: 'Clusters',
    shortHint: 'Zero epenthetic vowel in /sp, st, sk, -ts/',
    tip: 'Glue consonants directly together with zero extra vowel — don’t insert /e/ before s-clusters or inside codas.',
  },
  'linking-r': {
    id: 'linking-r',
    label: 'Linking R',
    shortHint: 'Smooth /r/ bridge across word boundaries',
    tip: 'Keep final /r/ silent at rest, then glide a soft British /ɹ/ only when the next word starts with a vowel.',
  },
  clipping: {
    id: 'clipping',
    label: 'Pre-fortis Clipping',
    shortHint: 'Shortened vowel before voiceless codas',
    tip: 'Cut the vowel short before voiceless /p, t, k, f, θ, s, ʃ, tʃ/ — holding it long makes it sound voiced.',
  },
  aspiration: {
    id: 'aspiration',
    label: 'Aspiration',
    shortHint: 'Strong puff on stressed /p, t, k/',
    tip: 'Release a crisp burst of air on stressed /p, t, k/ — softer than Persian /tʃ/-like affrication, firmer than unaspirated stops.',
  },
  'trap-a': {
    id: 'trap-a',
    label: 'TRAP /a/',
    shortHint: 'Open front-low /a/, distinct from /ɛ/',
    tip: 'Drop your jaw wider for open Modern SSB /a/ — Persian speakers often raise it into DRESS /ɛ/.',
  },
  'goose-front': {
    id: 'goose-front',
    label: 'GOOSE /ʉw/',
    shortHint: 'Fronted, lightly rounded /ʉw/ (less lip protrusion)',
    tip: 'Push the tongue forward to /ʉw/ with relaxed lips — avoid the heavy back-rounded Persian /uː/.',
  },
  'thought-cure': {
    id: 'thought-cure',
    label: 'THOUGHT-CURE /oː/',
    shortHint: 'Single modern monophthong /oː/ for sure/poor/thought',
    tip: 'Hold a steady, tense /oː/ with no trailing /r/ — don’t diphthongize or add rhotic colouring.',
  },
  schwa: {
    id: 'schwa',
    label: 'Schwa /ə/',
    shortHint: 'True central neutral reduction in unstressed syllables',
    tip: 'Relax your tongue completely to neutral /ə/ in unstressed syllables instead of spelling-based full vowels.',
  },
  elision: {
    id: 'elision',
    label: 'Elision',
    shortHint: 'Natural /t, d/ drop inside consonant runs',
    tip: 'Drop sandwiched /t, d/ between consonants so phrases flow without choppy stops.',
  },
  'fall-rise': {
    id: 'fall-rise',
    label: 'Fall-Rise',
    shortHint: 'Hedged British pragmatic contour',
    tip: 'Glide down then slightly up on the nuclear syllable to signal polite contrast or reservation.',
  },
  'stress-shift': {
    id: 'stress-shift',
    label: 'Stress Shift',
    shortHint: 'Rhythmic leftward stress shift before stressed nouns',
    tip: 'Shift primary stress leftward before another stressed noun so two heavy beats don’t collide.',
  },
};

export function featTag(f: FeatureTag): string {
  return `#feat:${f}`;
}

export function getFeatures(tags: string[]): FeatureTag[] {
  const out: FeatureTag[] = [];
  for (const t of tags) {
    if (t.startsWith('#feat:')) {
      const f = t.slice(6) as FeatureTag;
      if ((FEATURE_TAGS as readonly string[]).includes(f) && !out.includes(f)) {
        out.push(f);
      }
    }
  }
  return out;
}
