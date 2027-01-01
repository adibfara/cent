import type {
  ClipAnalysisRecord,
  LocalFeatureScore,
  LocalGatekeeperInfo,
  LocalHintItem,
  LocalSubscores,
  LocalWordScore,
  SpeechAnalysisTip,
  VideoClip,
} from '../types/entities';
import { extractYouTubeId } from '../../shared/media/UnifiedClipPlayer';
import { getAiConfig } from './aiConfig';

export const LOCAL_SCORER_MODEL_ID = 'local-modern-rp';

export type LocalAnalysisErrorCode =
  | 'ABORTED'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'
  | 'MISSING_VIDEO_ID'
  | 'MISSING_TRANSCRIPT';

export class LocalAnalysisError extends Error {
  readonly code: LocalAnalysisErrorCode;

  constructor(code: LocalAnalysisErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LocalAnalysisError';
    this.code = code;
  }
}

export interface LocalScoreApiResponse {
  overallScore: number;
  subscores: LocalSubscores;
  gatekeeper: LocalGatekeeperInfo;
  words: LocalWordScore[];
  features: LocalFeatureScore[];
  hints: LocalHintItem[];
  debug?: Record<string, unknown>;
}

function clampScore(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function toRubric5(score100: number): number {
  if (!Number.isFinite(score100)) return 0;
  return Math.max(0, Math.min(5, Math.round((score100 / 20) * 10) / 10));
}

function extensionFromMimeType(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('wav')) return '.wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return '.m4a';
  return '.webm';
}

const FEATURE_LABELS: Record<string, string> = {
  'flap-t': 'flap T',
  'non-rhotic': 'non-rhoticity',
};

function formatFeatureName(feature: string): string {
  return FEATURE_LABELS[feature] ?? feature;
}

function buildVerdict(data: LocalScoreApiResponse, overallScore: number): string {
  const { gatekeeper, features } = data;
  if (gatekeeper?.capped) {
    if (gatekeeper.reason === 'silence_or_no_speech') {
      return 'No clear speech detected in your recording.';
    }
    if (gatekeeper.reason === 'wrong_line_or_unintelligible') {
      return 'Spoken audio did not match the clip line.';
    }
    if (gatekeeper.reason === 'skipped_words') {
      return 'Some words were skipped or unclear.';
    }
  }

  if (overallScore >= 90) {
    return 'Natural Modern RP delivery across target features.';
  }

  const failedFeatures = (features ?? [])
    .filter((f) => !f.passed)
    .sort((a, b) => a.score - b.score);
  if (failedFeatures.length > 0) {
    return `Good effort — focus on ${formatFeatureName(failedFeatures[0].feature)} next take.`;
  }

  return 'Solid Modern RP delivery with minor polish needed.';
}

function buildNailed(data: LocalScoreApiResponse): string | null {
  if (data.gatekeeper?.capped) return null;
  const strong = (data.features ?? [])
    .filter(
      (f) =>
        f.passed &&
        f.score >= 88 &&
        (f.checks ?? []).every((c) => c.score >= 75),
    )
    .sort((a, b) => b.score - a.score);
  if (strong.length === 0) return null;
  return `Strong ${formatFeatureName(strong[0].feature)} (${Math.round(strong[0].score)}/100)`;
}

function makeRecordId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function analyzeRecordingWithLocalApi(params: {
  clip: VideoClip;
  audioBlob: Blob;
  audioMimeType: string;
  baseUrl?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ClipAnalysisRecord> {
  const { clip, audioBlob, audioMimeType, signal, fetchImpl = fetch } = params;

  const videoId = clip.videoId?.trim() || extractYouTubeId(clip.videoUrl) || '';
  if (!videoId) {
    throw new LocalAnalysisError(
      'MISSING_VIDEO_ID',
      'Clip is missing a YouTube video ID required by the local scorer.',
    );
  }

  const text = clip.transcript?.trim() || '';
  if (!text) {
    throw new LocalAnalysisError(
      'MISSING_TRANSCRIPT',
      'Clip is missing a transcript required by the local scorer.',
    );
  }

  const normalizedBaseUrl = (params.baseUrl?.trim() || getAiConfig().localScorerUrl).replace(
    /\/+$/,
    '',
  );

  const clipPayload = {
    videoId,
    id: clip.id,
    startSec: clip.startSec,
    endSec: clip.endSec,
    text,
    primaryFeat: clip.primaryFeat,
    matches: clip.matches ?? {},
    triggerWords: clip.triggerWords ?? [],
  };

  const filename = `recording${extensionFromMimeType(audioMimeType)}`;
  const formData = new FormData();
  formData.append('audio', audioBlob, filename);
  formData.append('clip', JSON.stringify(clipPayload));

  let response: Response;
  try {
    response = await fetchImpl(`${normalizedBaseUrl}/score`, {
      method: 'POST',
      body: formData,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new LocalAnalysisError('ABORTED', 'Analysis cancelled.', { cause: err });
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new LocalAnalysisError('ABORTED', 'Analysis cancelled.', { cause: err });
    }
    throw new LocalAnalysisError(
      'NETWORK_ERROR',
      `Could not reach local scoring backend at ${normalizedBaseUrl}. Start it with .\\backend\\start.ps1 and retry.`,
      { cause: err },
    );
  }

  if (!response.ok) {
    let detail = '';
    try {
      const errorBody = (await response.json()) as { detail?: unknown };
      if (typeof errorBody?.detail === 'string') {
        detail = errorBody.detail;
      } else if (errorBody?.detail !== undefined) {
        detail = JSON.stringify(errorBody.detail);
      }
    } catch {
      // ignore non-JSON error body
    }
    const suffix = detail ? `: ${detail}` : '';
    throw new LocalAnalysisError(
      'HTTP_ERROR',
      `Local scorer returned HTTP ${response.status}${suffix}`,
    );
  }

  let data: LocalScoreApiResponse;
  try {
    data = (await response.json()) as LocalScoreApiResponse;
  } catch (err) {
    throw new LocalAnalysisError(
      'INVALID_RESPONSE',
      'Local scorer returned invalid JSON.',
      { cause: err },
    );
  }

  if (
    !data ||
    typeof data !== 'object' ||
    typeof data.overallScore !== 'number' ||
    !data.subscores ||
    !data.gatekeeper
  ) {
    throw new LocalAnalysisError(
      'INVALID_RESPONSE',
      'Local scorer response is missing required fields.',
    );
  }

  const overallScore = clampScore(data.overallScore, 0, 100);
  const tips: SpeechAnalysisTip[] = (data.hints ?? []).map((h) => ({
    word: h.word,
    speakerDid: '',
    youDid: '',
    fix: h.message,
    severity: h.severity,
    confidence: 'high',
  }));

  return {
    id: makeRecordId(),
    clipId: clip.id,
    transcript: text,
    modelId: LOCAL_SCORER_MODEL_ID,
    overallScore,
    rubric: {
      vowels: toRubric5(data.subscores.phonemeAccuracy),
      consonantsAndNonRhoticity: toRubric5(data.subscores.featureChecks),
      rhythmStressLinking: toRubric5(data.subscores.prosodyRhythm),
      intonation: toRubric5(data.subscores.completeness),
    },
    verdict: buildVerdict(data, overallScore),
    nailed: buildNailed(data),
    tips,
    localDetails: {
      subscores: data.subscores,
      gatekeeper: data.gatekeeper,
      words: data.words ?? [],
      features: data.features ?? [],
      hints: data.hints ?? [],
      debug: data.debug ?? {},
    },
    createdAt: Date.now(),
  };
}
