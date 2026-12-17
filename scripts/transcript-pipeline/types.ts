export const DETERMINISTIC_FEATURES = [
  'dark-l',
  'glottal-t',
  'weak-forms',
  'clusters',
  'linking-r',
  'aspiration',
  'clipping',
  'trap-a',
  'goose-front',
  'thought-cure',
] as const;

export type DeterministicFeature = (typeof DETERMINISTIC_FEATURES)[number];

export const ROUND_ROBIN_FEATURE_ORDER: readonly DeterministicFeature[] = [
  'linking-r',
  'clusters',
  'thought-cure',
  'goose-front',
  'trap-a',
  'dark-l',
  'glottal-t',
  'aspiration',
  'clipping',
  'weak-forms',
] as const;

export interface RawChapter {
  title: string;
  timestamp?: string;
  startSec: number;
}

export interface RawTranscriptionSegment {
  timestamp?: string;
  startSec: number;
  text: string;
}

export interface RawTranscriptFile {
  videoId: string;
  youtubeUrl: string;
  name?: string;
  speaker?: string;
  chapters?: RawChapter[];
  transcription: RawTranscriptionSegment[];
}

export interface OutputChapter {
  title: string;
  startSec: number;
}

export interface OutputSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export type FeatureMatches = Partial<Record<DeterministicFeature, string[]>>;

export interface OutputClip {
  id: string;
  startSec: number;
  endSec: number;
  chapter: string;
  text: string;
  primaryFeat: DeterministicFeature;
  matches: FeatureMatches;
  triggerWords: string[];
}

export interface OutputTranscriptFile {
  schemaVersion: 1;
  videoId: string;
  youtubeUrl: string;
  speaker: string;
  chapters: OutputChapter[];
  clips: OutputClip[];
  segments: OutputSegment[];
}

export interface PhonemeAnalysis {
  /** Normalized IPA string without slashes, tie bars stripped, rhotics normalized to 'r'. */
  ipa: string;
  /** Ordered phonemes (stress markers omitted). */
  phonemes: string[];
  /** Indices into `phonemes` of every vowel token carrying primary stress (`ˈ`). */
  primaryStressedVowelIndices: number[];
  /** For each primary-stressed vowel index, the consonant onset of that stressed syllable. */
  primaryStressedOnsets: Map<number, string[]>;
  startsWithVowel: boolean;
  endsWithVowel: boolean;
}

export interface DictionaryLookupResult {
  word: string;
  variants: string[];
  primary: string;
  analysis: PhonemeAnalysis;
  source: 'custom' | 'en_UK' | 'core_fallback' | 'inflection';
}

export interface WordToken {
  index: number;
  surface: string;
  normalized: string;
  /** True if any punctuation appears immediately between this token and the next token, or at clip end. */
  followedByPunct: boolean;
  /** True if a clause/sentence boundary (., ?, !, ,, ;, :, —, –, …, standalone -) follows, or at clip end. */
  followedByClauseBreak: boolean;
  lookup: DictionaryLookupResult | null;
}

export interface DetectionResult {
  matches: FeatureMatches;
  /** Token indices in `tokens` that matched `weak-forms`, in order of appearance. */
  weakFormTokenIndices: number[];
  /** Count of dense 3-consonant / Persian-coda cluster words in `matches.clusters`. */
  denseClusterWords: string[];
  /** Unknown alphabetic words encountered in this text. */
  unknownWords: string[];
  /** Total alphabetic word tokens evaluated. */
  totalWordCount: number;
}
