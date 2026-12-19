import type { DictionaryIndex } from '../dictionary/dictionaryService';
import type {
  ClipAnalysisRecord,
  SpeechAnalysisTip,
  SpeechRubricScores,
  VideoClip,
} from '../types/entities';
import { FEATURE_META } from '../types/taxonomy';
import { extractYouTubeId } from '../../shared/media/UnifiedClipPlayer';
import { DEFAULT_GEMINI_MODEL } from './aiConfig';

export const MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB (safely under Gemini 20 MB total payload limit)
export const GEMINI_REQUEST_TIMEOUT_MS = 60_000;
export const GEMINI_VIDEO_PADDING_SEC = 0.2;

const SUPPORTED_AUDIO_MIMES = new Set<string>([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/opus',
]);

export type GeminiAnalysisErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'UNSUPPORTED_VIDEO_URL'
  | 'VIDEO_UNAVAILABLE'
  | 'INVALID_AUDIO'
  | 'INVALID_TIMESTAMPS'
  | 'MODEL_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'INVALID_RESPONSE'
  | 'API_ERROR';

export class GeminiAnalysisError extends Error {
  readonly code: GeminiAnalysisErrorCode;
  readonly status?: number;
  readonly shouldPromptApiKey: boolean;

  constructor(
    code: GeminiAnalysisErrorCode,
    message: string,
    options?: { status?: number; shouldPromptApiKey?: boolean },
  ) {
    super(message);
    this.name = 'GeminiAnalysisError';
    this.code = code;
    this.status = options?.status;
    this.shouldPromptApiKey = options?.shouldPromptApiKey ?? false;
  }
}

export const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rubric: {
      type: 'OBJECT',
      properties: {
        vowels: { type: 'INTEGER' },
        consonantsAndNonRhoticity: { type: 'INTEGER' },
        stressAndWeakForms: { type: 'INTEGER' },
        linkingAndRhythm: { type: 'INTEGER' },
        intonation: { type: 'INTEGER' },
      },
      required: [
        'vowels',
        'consonantsAndNonRhoticity',
        'stressAndWeakForms',
        'linkingAndRhythm',
        'intonation',
      ],
    },
    verdict: { type: 'STRING' },
    tips: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          word: { type: 'STRING' },
          speakerDid: { type: 'STRING' },
          youDid: { type: 'STRING' },
          fix: { type: 'STRING' },
        },
        required: ['word', 'speakerDid', 'youDid', 'fix'],
      },
    },
  },
  required: ['rubric', 'verdict', 'tips'],
} as const;

export function canonicalizeYouTubeUrl(videoUrl: string): string {
  const ytId = extractYouTubeId(videoUrl);
  if (!ytId) {
    throw new GeminiAnalysisError(
      'UNSUPPORTED_VIDEO_URL',
      'Only public YouTube clip links can be compared with Gemini right now.',
    );
  }
  return `https://www.youtube.com/watch?v=${ytId}`;
}

/** Formats seconds into a Gemini duration offset string (e.g. 162 -> "162s", 162.5 -> "162.5s"). */
export function formatOffsetSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) {
    throw new GeminiAnalysisError(
      'INVALID_TIMESTAMPS',
      'Clip timestamps are invalid for analysis.',
    );
  }
  const rounded = Math.round(sec * 1000) / 1000;
  return `${rounded}s`;
}

/** Strips codec suffixes (e.g. "audio/webm;codecs=opus" -> "audio/webm") for Gemini inlineData. */
export function normalizeGeminiAudioMime(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a') return 'audio/m4a';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base && SUPPORTED_AUDIO_MIMES.has(base)) return base;
  return 'audio/webm';
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function encodeAudioBlobToBase64(blob: Blob): Promise<string> {
  if (!blob || typeof blob.size !== 'number' || blob.size === 0) {
    throw new GeminiAnalysisError(
      'INVALID_AUDIO',
      'Your recording is empty. Please record again before analyzing.',
    );
  }
  if (blob.size > MAX_INLINE_AUDIO_BYTES) {
    throw new GeminiAnalysisError(
      'INVALID_AUDIO',
      'Recording is too large to analyze inline (max 15 MB). Please record a shorter take.',
    );
  }

  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return uint8ArrayToBase64(new Uint8Array(buffer));
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      } else {
        reject(new GeminiAnalysisError('INVALID_AUDIO', 'Could not read recorded audio data.'));
      }
    };
    reader.onerror = () =>
      reject(new GeminiAnalysisError('INVALID_AUDIO', 'Could not read recorded audio data.'));
    reader.readAsDataURL(blob);
  });
}

export function buildSpeechComparisonPrompt(
  clip: VideoClip,
  _dictIndex?: DictionaryIndex | null,
): string {
  const transcript = clip.transcript?.trim() || '(no transcript provided)';
  const featMeta = FEATURE_META[clip.primaryFeat];
  const targetLabel = featMeta ? featMeta.label : clip.primaryFeat;

  const lines = [
    'Evaluate Attachment 2 (the user audio recording) for natural Modern RP (Southern Standard British / SSB) pronunciation, using the speaker in Attachment 1 (the YouTube video segment) strictly as a real-audio Modern RP pronunciation reference.',
    '',
    'CRITICAL — Audit the actual audio of BOTH clips before judging (never fall back on generic textbook RP rules):',
    '- First listen carefully to what the video speaker in Attachment 1 ACTUALLY produces on each word — their real vowel qualities, consonant releases, and which words they stress or articulate strongly.',
    '- Real native speakers frequently stress or use strong/full forms on words that textbooks assume are reduced (e.g. emphasised, contrastive, demonstrative, or clause-initial function words like "to", "that", "for", "of", "can", "you", "and" spoken with full vowels instead of schwa; clearly released /t/ instead of glottal /ʔ/; or un-elided consonants).',
    '- NEVER claim the video speaker reduced a word to schwa /ə/, glottalised a /t/, dropped a syllable, or linked across a pause unless you genuinely heard them do so in Attachment 1.',
    '- If the video speaker stressed a word or used a strong/full pronunciation and the user matched it, that is CORRECT — never penalise it or advise reducing/weakening it.',
    '- Do NOT grade mimicry or performance style: ignore show-host/presenter energy, excitement, dramatic pitch swings, speaking speed, volume, voice timbre, and mic quality. A calmer, everyday tone in natural Modern RP (including other equally natural Modern RP stress/reduction choices) deserves full marks.',
    '',
    `Exact transcript: "${transcript}"`,
    `Lesson focus tag (context only — do NOT assume the video speaker applied this feature to every matching word; verify from Attachment 1 audio): ${targetLabel}`,
    '',
    'Score each of the 5 criteria strictly from 0 to 20 (consistent rubric across attempts):',
    '  0-5: Major drift / clear non-SSB habit throughout.',
    '  6-10: Inconsistent; noticeable non-SSB giveaways on key words.',
    '  11-15: Mostly natural Modern RP; 1-2 minor slips.',
    '  16-20: Natural, convincing Modern RP (even with a calmer or different personal tone).',
    '',
    'Criteria:',
    '1. vowels — TRAP /a/, GOOSE fronting /ʉw/, THOUGHT-CURE /oː/, schwa /ə/ (only on genuinely unstressed syllables), KIT vs FLEECE, pre-fortis clipping.',
    '2. consonantsAndNonRhoticity — non-rhotic coda /r/, dark /ɫ/, natural /t/ realization (only expect glottal /ʔ/ where natural or actually used by the speaker — never fault a released /t/ the speaker also released), aspirated /p,t,k/, clean clusters without extra vowels.',
    '3. stressAndWeakForms — accurate lexical stress and natural strong-vs-weak contrast: reduce genuinely unstressed function words (where the speaker reduced them or where a full vowel sounds non-SSB), while respecting strong/full vowels on stressed, demonstrative, clause-initial, or speaker-emphasised words.',
    '4. linkingAndRhythm — natural linking/intrusive /r/ (where no pause occurs), smooth word joins, natural stress-timed flow.',
    '5. intonation — plausible, natural Modern RP cadence and phrase-end contours (do NOT penalise a neutral, conversational tone vs. excited or show-host delivery).',
    '',
    'Output rules (strict — zero filler, zero cheerleading, zero fluff):',
    '- verdict: 1 short, plain-English sentence (max 18 words) naming the single biggest Modern RP giveaway or confirming it sounds natural.',
    '- Do not write "Great job", "Overall", or generic encouragement. Skip trivial style/energy differences.',
    '- tips: 0 to 4 clearly audible, highest-impact Modern RP giveaways only (ordered most noticeable first). If pronunciation already sounds natural Modern RP with no clear slips, return an empty array [] rather than inventing a textbook nitpick.',
    '  - Verification gate for EVERY tip: before including a word, verify directly from the audio that (1) Attachment 1 genuinely produced what you write in speakerDid, (2) Attachment 2 audibly differed in youDid, and (3) the user version is an actual non-SSB giveaway (not matching the speaker\'s real stress/strong form, and not a valid Modern RP variant). If uncertain, omit the tip.',
    '  - word: the exact word or short phrase where the accent slipped.',
    '  - speakerDid: brief plain-English note of what you literally heard the video speaker pronounce on this word (max 10 words).',
    '  - youDid: brief plain-English note of what you literally heard the user pronounce on this word (max 10 words).',
    '  - fix: one concrete physical/mouth cue to try next take (max 14 words).',
    '- If the user audio is silent, unintelligible, or a completely different sentence, score low across criteria and state that plainly in verdict.',
    '- Judge solely from the audio you actually hear; never invent differences or cite generic RP rules that contradict the video.',
  ];

  return lines.join('\n');
}

export interface GeminiRequestBody {
  contents: Array<{
    role: 'user';
    parts: Array<
      | {
          fileData: { mimeType: string; fileUri: string };
          videoMetadata: { startOffset: string; endOffset: string };
        }
      | {
          inlineData: { mimeType: string; data: string };
        }
      | { text: string }
    >;
  }>;
  generationConfig: {
    temperature: number;
    responseMimeType: 'application/json';
    responseSchema: typeof ANALYSIS_RESPONSE_SCHEMA;
  };
}

export function buildGeminiRequestBody(params: {
  clip: VideoClip;
  audioBase64: string;
  audioMimeType: string;
  dictIndex?: DictionaryIndex | null;
}): GeminiRequestBody {
  const { clip, audioBase64, audioMimeType, dictIndex = null } = params;
  const canonicalUrl = canonicalizeYouTubeUrl(clip.videoUrl);

  if (!Number.isFinite(clip.startSec) || !Number.isFinite(clip.endSec) || clip.endSec <= clip.startSec) {
    throw new GeminiAnalysisError(
      'INVALID_TIMESTAMPS',
      'Clip start/end timestamps are invalid for comparison.',
    );
  }

  return {
    contents: [
      {
        role: 'user',
        parts: [
          {
            fileData: {
              mimeType: 'video/*',
              fileUri: canonicalUrl,
            },
            videoMetadata: {
              // Add 0.2s buffer before and after lesson timestamps for cleaner clip boundaries
              startOffset: formatOffsetSec(Math.max(0, clip.startSec - GEMINI_VIDEO_PADDING_SEC)),
              endOffset: formatOffsetSec(clip.endSec + GEMINI_VIDEO_PADDING_SEC),
            },
          },
          {
            inlineData: {
              mimeType: normalizeGeminiAudioMime(audioMimeType),
              data: audioBase64,
            },
          },
          {
            text: buildSpeechComparisonPrompt(clip, dictIndex),
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: ANALYSIS_RESPONSE_SCHEMA,
    },
  };
}

function clampAxis(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.round(n)));
}

function cleanText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : fallback;
}

export function parseGeminiAnalysisJson(rawJsonText: string): {
  overallScore: number;
  rubric: SpeechRubricScores;
  verdict: string;
  tips: SpeechAnalysisTip[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned unreadable JSON. Please retry.',
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new GeminiAnalysisError(
      'INVALID_RESPONSE',
      'Gemini returned an unexpected response format.',
    );
  }

  const obj = parsed as Record<string, unknown>;
  const rawRubric = (obj.rubric ?? {}) as Record<string, unknown>;

  const rubric: SpeechRubricScores = {
    vowels: clampAxis(rawRubric.vowels),
    consonantsAndNonRhoticity: clampAxis(rawRubric.consonantsAndNonRhoticity),
    stressAndWeakForms: clampAxis(rawRubric.stressAndWeakForms),
    linkingAndRhythm: clampAxis(rawRubric.linkingAndRhythm),
    intonation: clampAxis(rawRubric.intonation),
  };

  const overallScore =
    rubric.vowels +
    rubric.consonantsAndNonRhoticity +
    rubric.stressAndWeakForms +
    rubric.linkingAndRhythm +
    rubric.intonation;

  const verdict = cleanText(obj.verdict, 'Comparison complete.');

  const rawTips = Array.isArray(obj.tips) ? obj.tips : [];
  const tips: SpeechAnalysisTip[] = [];
  for (const item of rawTips.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const word = cleanText(t.word);
    const speakerDid = cleanText(t.speakerDid);
    const youDid = cleanText(t.youDid);
    const fix = cleanText(t.fix);
    if (!word && !fix) continue;
    tips.push({
      word: word || 'General',
      speakerDid,
      youDid,
      fix,
    });
  }

  return { overallScore, rubric, verdict, tips };
}

function mapHttpError(status: number, bodyText: string, modelId: string): GeminiAnalysisError {
  let apiMessage = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string; status?: string } };
    apiMessage = parsed.error?.message?.trim() ?? '';
  } catch {
    apiMessage = bodyText.trim().slice(0, 200);
  }

  const lower = apiMessage.toLowerCase();

  if (
    status === 401 ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key')
  ) {
    return new GeminiAnalysisError(
      'INVALID_API_KEY',
      'Your Gemini API key was rejected. Check or replace your key.',
      { status, shouldPromptApiKey: true },
    );
  }

  if (
    lower.includes('youtube') ||
    lower.includes('video is private') ||
    lower.includes('video unavailable') ||
    lower.includes('unable to access') ||
    lower.includes('cannot access video') ||
    lower.includes('file uri')
  ) {
    return new GeminiAnalysisError(
      'VIDEO_UNAVAILABLE',
      'Gemini could not access this YouTube video (it may be private, age-restricted, or unavailable).',
      { status },
    );
  }

  if (status === 403) {
    return new GeminiAnalysisError(
      'INVALID_API_KEY',
      apiMessage || 'Access denied by Gemini API. Check your API key permissions.',
      { status, shouldPromptApiKey: true },
    );
  }

  if (status === 404) {
    return new GeminiAnalysisError(
      'MODEL_NOT_FOUND',
      `Model "${modelId}" was not found or is unavailable for your key.`,
      { status },
    );
  }

  if (status === 429) {
    return new GeminiAnalysisError(
      'RATE_LIMITED',
      'Gemini rate limit or quota hit. Wait a moment and try again.',
      { status },
    );
  }

  return new GeminiAnalysisError(
    'API_ERROR',
    apiMessage || `Gemini API error (HTTP ${status}).`,
    { status },
  );
}

export async function analyzeRecordingWithGemini(params: {
  clip: VideoClip;
  audioBlob: Blob;
  audioMimeType: string;
  apiKey: string;
  modelId?: string;
  dictIndex?: DictionaryIndex | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ClipAnalysisRecord> {
  const {
    clip,
    audioBlob,
    audioMimeType,
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    dictIndex = null,
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiAnalysisError(
      'MISSING_API_KEY',
      'Add your Gemini API key to analyze recordings.',
      { shouldPromptApiKey: true },
    );
  }

  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;

  // Validate URL & timestamps before encoding audio
  canonicalizeYouTubeUrl(clip.videoUrl);
  const audioBase64 = await encodeAudioBlobToBase64(audioBlob);
  const body = buildGeminiRequestBody({
    clip,
    audioBase64,
    audioMimeType,
    dictIndex,
  });

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, GEMINI_REQUEST_TIMEOUT_MS);

  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId);
      throw new GeminiAnalysisError('ABORTED', 'Analysis cancelled.');
    }
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(trimmedModel)}:generateContent`;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw mapHttpError(response.status, errText, trimmedModel);
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        finishReason?: string;
      }>;
      promptFeedback?: { blockReason?: string };
    };

    if (payload.promptFeedback?.blockReason) {
      throw new GeminiAnalysisError(
        'INVALID_RESPONSE',
        `Request blocked by Gemini (${payload.promptFeedback.blockReason}).`,
      );
    }

    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const textPart = parts.find((p) => !p.thought && typeof p.text === 'string')?.text;

    if (!textPart) {
      throw new GeminiAnalysisError(
        'INVALID_RESPONSE',
        'Gemini returned an empty response. Please try again.',
      );
    }

    const parsed = parseGeminiAnalysisJson(textPart);
    const now = Date.now();

    return {
      id: `anl-${now}-${Math.random().toString(36).slice(2, 7)}`,
      clipId: clip.id,
      transcript: clip.transcript?.trim() ?? '',
      modelId: trimmedModel,
      overallScore: parsed.overallScore,
      rubric: parsed.rubric,
      verdict: parsed.verdict,
      tips: parsed.tips,
      createdAt: now,
    };
  } catch (err) {
    if (err instanceof GeminiAnalysisError) {
      throw err;
    }
    if (timedOut) {
      throw new GeminiAnalysisError(
        'TIMEOUT',
        'Analysis timed out. Please check your connection and retry.',
      );
    }
    if (
      signal?.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new GeminiAnalysisError('ABORTED', 'Analysis cancelled.');
    }
    throw new GeminiAnalysisError(
      'NETWORK_ERROR',
      'Network error reaching Gemini API. Check your internet connection and retry.',
    );
  } finally {
    globalThis.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
