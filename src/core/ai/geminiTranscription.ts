import {
  DEFAULT_GEMINI_TRANSCRIPTION_MODEL,
  getTranscriptionModelId,
} from './aiConfig';
import {
  buildInlineAudioPart,
  GeminiAnalysisError,
  generateGeminiContent,
  requireGeminiApiKey,
} from './geminiClient';

export const TRANSCRIPTION_PROMPT = [
  'Transcribe the English speech in this audio recording verbatim.',
  'Output ONLY the transcription as plain text.',
  '- Preserve contractions, filler words, false starts, and repeated words as spoken.',
  '- Do not correct grammar, summarize, translate, or add commentary.',
  '- If there is no intelligible speech, return an empty string.',
].join('\n');

export function cleanTranscriptionText(raw: string): string {
  let text = raw.trim();
  const fenceMatch = text.match(/^```(?:text|plaintext)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith('“') && text.endsWith('”')) ||
      (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s+/g, ' ').trim();
}

export async function transcribeAudioWithGemini(params: {
  audioBlob: Blob;
  audioMimeType: string;
  apiKey: string;
  modelId?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const {
    audioBlob,
    audioMimeType,
    apiKey,
    modelId = getTranscriptionModelId(),
    signal,
    fetchImpl = fetch,
  } = params;

  const trimmedKey = requireGeminiApiKey(apiKey);
  const trimmedModel = modelId.trim() || DEFAULT_GEMINI_TRANSCRIPTION_MODEL;
  const audioPart = await buildInlineAudioPart(audioBlob, audioMimeType);

  const body = {
    contents: [
      {
        role: 'user',
        parts: [audioPart, { text: TRANSCRIPTION_PROMPT }],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'text/plain',
      maxOutputTokens: 1024,
    },
  };

  const textPart = await generateGeminiContent({
    apiKey: trimmedKey,
    modelId: trimmedModel,
    body,
    signal,
    fetchImpl,
  });

  const transcript = cleanTranscriptionText(textPart);
  if (!transcript) {
    throw new GeminiAnalysisError(
      'NO_SPEECH',
      'No intelligible speech was detected. Try recording again or type the transcript.',
    );
  }
  return transcript;
}
