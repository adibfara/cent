import { DEFAULT_GEMINI_MODEL } from './aiConfig';

export const MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB (safely under Gemini 20 MB total payload limit)
export const GEMINI_REQUEST_TIMEOUT_MS = 60_000;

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
  | 'INVALID_TRANSCRIPT'
  | 'NO_SPEECH'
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

export function requireGeminiApiKey(apiKey: string): string {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiAnalysisError(
      'MISSING_API_KEY',
      'Add your Gemini API key to use AI features.',
      { shouldPromptApiKey: true },
    );
  }
  return trimmedKey;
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
      'Your recording is empty. Please record again before using AI.',
    );
  }
  if (blob.size > MAX_INLINE_AUDIO_BYTES) {
    throw new GeminiAnalysisError(
      'INVALID_AUDIO',
      'Recording is too large to process inline (max 15 MB). Please record a shorter take.',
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

export async function buildInlineAudioPart(
  audioBlob: Blob,
  audioMimeType: string,
): Promise<{ inlineData: { mimeType: string; data: string } }> {
  const data = await encodeAudioBlobToBase64(audioBlob);
  return {
    inlineData: {
      mimeType: normalizeGeminiAudioMime(audioMimeType),
      data,
    },
  };
}

function mapHttpError(
  status: number,
  bodyText: string,
  modelId: string,
  options?: { youtubeVideo?: boolean },
): GeminiAnalysisError {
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
    options?.youtubeVideo &&
    (lower.includes('youtube') ||
      lower.includes('video is private') ||
      lower.includes('video unavailable') ||
      lower.includes('unable to access') ||
      lower.includes('cannot access video') ||
      lower.includes('file uri'))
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

export interface GeminiModalityTokenCount {
  modality?: string;
  tokenCount?: number;
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
  promptTokensDetails?: GeminiModalityTokenCount[];
}

export interface GeminiGenerateContentResult {
  text: string;
  usageMetadata?: GeminiUsageMetadata;
}

export async function generateGeminiContentWithUsage(params: {
  apiKey: string;
  modelId?: string;
  body: unknown;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  youtubeVideo?: boolean;
}): Promise<GeminiGenerateContentResult> {
  const {
    apiKey,
    modelId = DEFAULT_GEMINI_MODEL,
    body,
    signal,
    fetchImpl = fetch,
    youtubeVideo = false,
  } = params;

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_MODEL;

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
      throw new GeminiAnalysisError('ABORTED', 'AI request cancelled.');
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
      throw mapHttpError(response.status, errText, trimmedModel, { youtubeVideo });
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        finishReason?: string;
      }>;
      promptFeedback?: { blockReason?: string };
      usageMetadata?: GeminiUsageMetadata;
    };

    if (payload.promptFeedback?.blockReason) {
      throw new GeminiAnalysisError(
        'INVALID_RESPONSE',
        `Request blocked by Gemini (${payload.promptFeedback.blockReason}).`,
      );
    }

    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const textPart = parts.find(
      (part) => !part.thought && typeof part.text === 'string',
    )?.text;

    if (!textPart) {
      throw new GeminiAnalysisError(
        'INVALID_RESPONSE',
        'Gemini returned an empty response. Please try again.',
      );
    }

    return {
      text: textPart,
      usageMetadata: payload.usageMetadata,
    };
  } catch (err) {
    if (err instanceof GeminiAnalysisError) {
      throw err;
    }
    if (timedOut) {
      throw new GeminiAnalysisError(
        'TIMEOUT',
        'AI request timed out. Please check your connection and retry.',
      );
    }
    if (
      signal?.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new GeminiAnalysisError('ABORTED', 'AI request cancelled.');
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

export async function generateGeminiContent(params: {
  apiKey: string;
  modelId?: string;
  body: unknown;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  youtubeVideo?: boolean;
}): Promise<string> {
  const result = await generateGeminiContentWithUsage(params);
  return result.text;
}
