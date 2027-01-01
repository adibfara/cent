import type { FeatureTag, PracticeMode } from './taxonomy';

export type Rating = 'clean' | 'shaky' | 'slipped';

export type ClipSource = 'transcript' | 'custom';

export type FeatureMatches = Partial<Record<FeatureTag, string[]>>;

export interface SrsHistoryEntry {
  at: number;
  rating: Rating;
}

export interface SrsState {
  interval: number; // days
  ease: number;
  repetitions: number;
  dueAt: number; // epoch ms
  history: SrsHistoryEntry[];
}

export interface VideoClip {
  id: string;
  source: ClipSource;
  videoUrl: string;
  videoId?: string;
  startSec: number;
  endSec: number;
  speaker?: string;
  chapter?: string;
  transcript?: string;
  primaryFeat: FeatureTag;
  secondaryFeats?: FeatureTag[];
  matches?: FeatureMatches;
  listenFor?: string;
  triggerWords?: string[];
  hidden?: boolean;
  srs: SrsState;
  createdAt: number;
  updatedAt: number;
}

export interface ClipSrsRecord {
  clipId: string;
  srs: SrsState;
  updatedAt: number;
}

export interface HiddenClipRecord {
  clipId: string;
  hiddenAt: number;
}

export interface ClipTextOverrideRecord {
  clipId: string;
  transcript: string;
  updatedAt: number;
}

export type SlipStatus = 'queued' | 'mastered';

export interface LoggedSlip {
  id: string;
  wordOrPhrase: string;
  contextNote?: string;
  features: FeatureTag[];
  createdAt: number;
  updatedAt?: number;
  status: SlipStatus;
  count?: number;
}

export interface AudioRecording {
  id: string;
  promptText?: string;
  sessionNumber?: number;
  features: FeatureTag[];
  triggers?: string[];
  usedTriggers?: string[];
  durationSec: number;
  mimeType: string;
  blob: Blob;
  createdAt: number;
  auditedAt?: number;
  auditRatings?: Partial<Record<FeatureTag, Rating>>;
}

export interface RatingEvent {
  id?: number;
  clipId?: string;
  feature: FeatureTag;
  mode: PracticeMode;
  rating: Rating;
  durationSec?: number;
  createdAt: number;
}

export type SpeechTipSeverity = 'major' | 'minor';
export type SpeechTipConfidence = 'high' | 'medium' | 'low';

export interface SpeechAnalysisTip {
  word: string;
  speakerDid: string;
  youDid: string;
  fix: string;
  severity?: SpeechTipSeverity;
  confidence?: SpeechTipConfidence;
}

export interface FreeSpeechAnalysisTip {
  word: string;
  youDid: string;
  fix: string;
}

/** Legacy 5-axis 0–20 rubric (still used by Free Speech standalone mode). */
export interface SpeechRubricScores {
  vowels: number;                    // 0–20
  consonantsAndNonRhoticity: number; // 0–20
  stressAndWeakForms: number;        // 0–20
  linkingAndRhythm: number;          // 0–20
  intonation: number;                // 0–20
}

/** 4-axis weighted Modern RP clip rubric (each 0–5; weighted 30 / 30 / 25 / 15 -> 0–100). */
export interface ClipRubricScores {
  vowels: number;                    // 0–5 (30%)
  consonantsAndNonRhoticity: number; // 0–5 (30%)
  rhythmStressLinking: number;       // 0–5 (25%)
  intonation: number;                // 0–5 (15%)
}

export interface ReferenceFunctionWord {
  word: string;
  context: string;
  form: 'strong' | 'weak';
  heardAs: string;
}

export interface ReferenceLinkingBoundary {
  pair: string;
  status: 'linked' | 'paused' | 'broken_no_link';
  heardAs: string;
}

export interface ReferenceNotableFeature {
  word: string;
  feature: string;
  heardAs: string;
}

export interface ReferenceDeliveryMap {
  annotatedTranscript: string;
  functionWords: ReferenceFunctionWord[];
  linkingBoundaries: ReferenceLinkingBoundary[];
  notableFeatures: ReferenceNotableFeature[];
}

export interface ClipReferenceMapRecord {
  clipId: string;
  promptVersion: string;
  transcript: string;
  modelId: string;
  referenceMap: ReferenceDeliveryMap;
  createdAt: number;
  updatedAt: number;
}

export interface LocalSubscores {
  phonemeAccuracy: number;
  featureChecks: number;
  prosodyRhythm: number;
  completeness: number;
}

export interface LocalGatekeeperInfo {
  capped: boolean;
  capValue: number | null;
  reason: string | null;
  rawOverallScore: number;
  phonemeCoverage: number;
  wordCoverage: number;
}

export interface LocalPhonemeScore {
  phoneme: string;
  startSec: number;
  endSec: number;
  gopScore: number;
  margin: number;
  topAlternative?: string | null;
  whitelisted?: boolean;
}

export interface LocalWordScore {
  word: string;
  index: number;
  score: number;
  gopScore: number;
  startSec: number;
  endSec: number;
  expectedIpa: string;
  decodedIpa: string;
  features: string[];
  isTriggerWord: boolean;
  phonemes: LocalPhonemeScore[];
}

export interface LocalFeatureWordCheck {
  word: string;
  wordIndex: number;
  score: number;
  passed: boolean;
  isTriggerWord: boolean;
  method: string;
  metrics: Record<string, unknown>;
}

export interface LocalFeatureScore {
  feature: string;
  score: number;
  weight: number;
  isPrimary: boolean;
  passed: boolean;
  checks: LocalFeatureWordCheck[];
}

export interface LocalHintItem {
  feature: string;
  word: string;
  severity: 'major' | 'minor';
  message: string;
}

export interface LocalSpeechAnalysisDetails {
  subscores: LocalSubscores;
  gatekeeper: LocalGatekeeperInfo;
  words: LocalWordScore[];
  features: LocalFeatureScore[];
  hints: LocalHintItem[];
  debug: Record<string, unknown>;
}

export interface ClipAnalysisRecord {
  id: string;
  clipId: string;
  transcript: string;
  modelId: string;
  overallScore: number; // 0–100
  rubric: ClipRubricScores;
  verdict: string;
  nailed?: string | null;
  tips: SpeechAnalysisTip[];
  localDetails?: LocalSpeechAnalysisDetails;
  createdAt: number;
}

export interface ClipBestScoreRecord {
  clipId: string;
  bestScore: number; // 0–100
  bestAnalysisId: string;
  attemptsCount: number;
  updatedAt: number;
}

export interface FreeSpeechAnalysisRecord {
  id: string;
  transcript: string;
  modelId: string;
  overallScore: number; // 0–100
  rubric: SpeechRubricScores;
  verdict: string;
  tips: FreeSpeechAnalysisTip[];
  createdAt: number;
}
