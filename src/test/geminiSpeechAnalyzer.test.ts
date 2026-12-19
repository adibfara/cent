import { describe, expect, it, vi } from 'vitest';
import {
  analyzeRecordingWithGemini,
  buildGeminiRequestBody,
  buildSpeechComparisonPrompt,
  canonicalizeYouTubeUrl,
  formatOffsetSec,
  GeminiAnalysisError,
  normalizeGeminiAudioMime,
  parseGeminiAnalysisJson,
} from '../core/ai/geminiSpeechAnalyzer';
import { createInitialSrs } from '../core/srs/scheduler';
import type { VideoClip } from '../core/types/entities';

function makeClip(overrides: Partial<VideoClip> = {}): VideoClip {
  return {
    id: '0m60QbT85Tc_162_169',
    source: 'transcript',
    videoUrl: 'https://www.youtube.com/watch?v=0m60QbT85Tc&t=10s',
    videoId: '0m60QbT85Tc',
    startSec: 162,
    endSec: 169,
    speaker: 'Mark',
    transcript: 'We could move a game into a different medium.',
    primaryFeat: 'dark-l',
    matches: { 'weak-forms': ['could', 'a'], 'dark-l': ['world'] },
    srs: createInitialSrs(0),
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('geminiSpeechAnalyzer', () => {
  it('canonicalizes YouTube URLs and strips query timestamps like &t=10s', () => {
    expect(canonicalizeYouTubeUrl('https://www.youtube.com/watch?v=0m60QbT85Tc&t=10s')).toBe(
      'https://www.youtube.com/watch?v=0m60QbT85Tc',
    );
    expect(canonicalizeYouTubeUrl('https://youtu.be/abc123XYZ?si=foo')).toBe(
      'https://www.youtube.com/watch?v=abc123XYZ',
    );
    expect(() => canonicalizeYouTubeUrl('https://example.com/clip.mp4')).toThrowError(
      GeminiAnalysisError,
    );
  });

  it('formats unpadded offset seconds and normalizes audio MIME types', () => {
    expect(formatOffsetSec(162)).toBe('162s');
    expect(formatOffsetSec(162.5)).toBe('162.5s');
    expect(formatOffsetSec(0)).toBe('0s');
    expect(() => formatOffsetSec(-1)).toThrowError(GeminiAnalysisError);

    expect(normalizeGeminiAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeGeminiAudioMime('audio/mp4')).toBe('audio/mp4');
    expect(normalizeGeminiAudioMime('audio/ogg;codecs=opus')).toBe('audio/ogg');
    expect(normalizeGeminiAudioMime('audio/x-m4a')).toBe('audio/m4a');
  });

  it('builds a single multimodal request with 0.2s buffer before and after timestamps (clamped at 0)', () => {
    const clip = makeClip({ startSec: 162, endSec: 169 });
    const body = buildGeminiRequestBody({
      clip,
      audioBase64: 'ZmFrZQ==',
      audioMimeType: 'audio/webm;codecs=opus',
      dictIndex: null,
    });

    const parts = body.contents[0].parts;
    expect(parts).toHaveLength(3);

    const videoPart = parts[0] as {
      fileData: { mimeType: string; fileUri: string };
      videoMetadata: { startOffset: string; endOffset: string };
    };
    expect(videoPart.fileData.fileUri).toBe('https://www.youtube.com/watch?v=0m60QbT85Tc');
    expect(videoPart.fileData.mimeType).toBe('video/*');
    // Adds 0.2s buffer before and after lesson timestamps (162 -> 161.8s, 169 -> 169.2s)
    expect(videoPart.videoMetadata).toEqual({
      startOffset: '161.8s',
      endOffset: '169.2s',
    });

    // Clamps startOffset at 0s when clip starts near 0
    const earlyBody = buildGeminiRequestBody({
      clip: makeClip({ startSec: 0.1, endSec: 3 }),
      audioBase64: 'ZmFrZQ==',
      audioMimeType: 'audio/webm',
      dictIndex: null,
    });
    const earlyVideoPart = earlyBody.contents[0].parts[0] as {
      videoMetadata: { startOffset: string; endOffset: string };
    };
    expect(earlyVideoPart.videoMetadata).toEqual({
      startOffset: '0s',
      endOffset: '3.2s',
    });

    const audioPart = parts[1] as { inlineData: { mimeType: string; data: string } };
    expect(audioPart.inlineData).toEqual({
      mimeType: 'audio/webm',
      data: 'ZmFrZQ==',
    });

    const textPart = parts[2] as { text: string };
    expect(textPart.text).toContain(clip.transcript!);
    expect(textPart.text).toContain('Dark L');
    expect(textPart.text).toContain('pronunciation reference');
    expect(textPart.text).toContain('Do NOT grade mimicry or performance style');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('omits heuristic stress/weak-form annotations and instructs audio-first verification', () => {
    const clip = makeClip({
      transcript:
        'That single sentence makes the game sound interesting and unique. To help with this, you can try to imagine...',
      primaryFeat: 'weak-forms',
      matches: {
        'weak-forms': ['That', 'the', 'and', 'To', 'you', 'can'],
        'glottal-t': ['That'],
        'dark-l': ['single'],
      },
    });

    const prompt = buildSpeechComparisonPrompt(clip, null);

    expect(prompt).toContain(clip.transcript!);
    expect(prompt).toContain('Weak Forms');
    // Must not inject text-heuristic weak-form parens or cue annotations that contradict speaker audio
    expect(prompt).not.toContain('Stress & cue guide');
    expect(prompt).not.toContain('(to)');
    expect(prompt).not.toContain('(that)');
    expect(prompt).not.toContain('Reduced function words: can, to, for, of');
    // Must instruct acoustic-first verification and allow zero tips when clean
    expect(prompt).toContain('Attachment 1 ACTUALLY produces');
    expect(prompt).toContain('empty array []');
  });

  it('clamps rubric sub-scores and sums them deterministically into overallScore', () => {
    const parsed = parseGeminiAnalysisJson(
      JSON.stringify({
        rubric: {
          vowels: 25,
          consonantsAndNonRhoticity: -3,
          stressAndWeakForms: 14.6,
          linkingAndRhythm: 12,
          intonation: 15,
        },
        verdict: '  Final L stayed too bright; vowels drifted on move.  ',
        tips: [
          {
            word: 'different',
            speakerDid: 'Dropped middle syllable, soft T',
            youDid: 'Released crisp dental T',
            fix: 'Cut airflow briefly in your throat',
          },
        ],
      }),
    );

    expect(parsed.rubric).toEqual({
      vowels: 20,
      consonantsAndNonRhoticity: 0,
      stressAndWeakForms: 15,
      linkingAndRhythm: 12,
      intonation: 15,
    });
    expect(parsed.overallScore).toBe(62);
    expect(parsed.verdict).toBe('Final L stayed too bright; vowels drifted on move.');
    expect(parsed.tips).toHaveLength(1);

    const cleanParsed = parseGeminiAnalysisJson(
      JSON.stringify({
        rubric: {
          vowels: 19,
          consonantsAndNonRhoticity: 19,
          stressAndWeakForms: 20,
          linkingAndRhythm: 19,
          intonation: 19,
        },
        verdict: 'Natural Modern RP throughout with accurate vowels and stress.',
        tips: [],
      }),
    );
    expect(cleanParsed.overallScore).toBe(96);
    expect(cleanParsed.tips).toEqual([]);
  });

  it('calls the configured Gemini model endpoint with x-goog-api-key and parses response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'internal reasoning...', thought: true },
                  {
                    text: JSON.stringify({
                      rubric: {
                        vowels: 16,
                        consonantsAndNonRhoticity: 14,
                        stressAndWeakForms: 17,
                        linkingAndRhythm: 15,
                        intonation: 16,
                      },
                      verdict: 'Close match overall; darken the final L on world.',
                      tips: [
                        {
                          word: 'world',
                          speakerDid: 'Dark retracted L',
                          youDid: 'Bright front L',
                          fix: 'Pull tongue back like "oo" before L.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await analyzeRecordingWithGemini({
      clip: makeClip(),
      audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm;codecs=opus',
      apiKey: 'test-key-123',
      modelId: 'gemini-helium',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key-123');
    expect(result.overallScore).toBe(78);
    expect(result.modelId).toBe('gemini-helium');
    expect(result.clipId).toBe('0m60QbT85Tc_162_169');
  });

  it('maps missing key, auth errors, private videos, and invalid models to typed errors', async () => {
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: '',
      }),
    ).rejects.toMatchObject({ code: 'MISSING_API_KEY', shouldPromptApiKey: true });

    const authFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'bad-key',
        fetchImpl: authFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_API_KEY', shouldPromptApiKey: true });

    const videoFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'YouTube video is private.' } }), {
        status: 403,
      }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'good-key',
        fetchImpl: videoFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'VIDEO_UNAVAILABLE', shouldPromptApiKey: false });

    const modelFail = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 }),
    );
    await expect(
      analyzeRecordingWithGemini({
        clip: makeClip(),
        audioBlob: new Blob(['abc'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'good-key',
        modelId: 'missing-model',
        fetchImpl: modelFail as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
  });
});
