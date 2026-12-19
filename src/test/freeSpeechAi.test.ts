import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GEMINI_TRANSCRIPTION_MODEL,
  getTranscriptionModelId,
} from '../core/ai/aiConfig';
import {
  analyzeFreeSpeechWithGemini,
  buildFreeSpeechAnalysisPrompt,
  FREE_SPEECH_RESPONSE_SCHEMA,
  parseFreeSpeechAnalysisJson,
} from '../core/ai/freeSpeechAnalyzer';
import { GeminiAnalysisError } from '../core/ai/geminiClient';
import {
  cleanTranscriptionText,
  transcribeAudioWithGemini,
  TRANSCRIPTION_PROMPT,
} from '../core/ai/geminiTranscription';

function makeGeminiResponse(parts: Array<{ text?: string; thought?: boolean }>) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('Free Speech AI analyzers', () => {
  it('builds a sole-voice Modern RP prompt without any reference speaker or clip', () => {
    const prompt = buildFreeSpeechAnalysisPrompt('  I really can’t believe it’s already Friday.  ');

    expect(prompt).toContain('I really can’t believe it’s already Friday.');
    expect(prompt).toContain('Score the user’s pronunciation based on natural Modern RP');
    expect(prompt).toContain('The user has read the transcription below');
    expect(prompt).not.toContain('NO reference speaker');
    expect(prompt).not.toContain('golden recording');
    expect(prompt).toContain('natural Modern RP');
    expect(prompt).toContain('Use the transcript only to identify the words');
    expect(prompt).not.toContain('Attachment 2');
    expect(prompt).not.toContain('video speaker in Attachment 1');
    expect(prompt).not.toContain('YouTube');
    expect(prompt).not.toContain('speakerDid');
    expect(prompt).toContain('return an empty array []');
  });

  it('parses and clamps Free Speech rubric scores, verdict, and tips', () => {
    const parsed = parseFreeSpeechAnalysisJson(
      JSON.stringify({
        rubric: {
          vowels: 22,
          consonantsAndNonRhoticity: 14.6,
          stressAndWeakForms: 16,
          linkingAndRhythm: -4,
          intonation: 18,
        },
        verdict: '  Vowels are close; keep the final /t/ crisp.  ',
        tips: [
          {
            word: 'water',
            youDid: 'Flapped T sounding American',
            fix: 'Tap tongue sharply behind the top teeth.',
          },
          {
            word: 'later',
            youDid: 'Too much schwa',
            fix: 'Use a clear FLEECE vowel.',
          },
          {
            word: 'extra',
            youDid: 'Skip',
            fix: 'Skip.',
          },
          {
            word: 'fourth',
            youDid: 'Skip',
            fix: 'Skip.',
          },
          {
            word: 'fifth',
            youDid: 'Should be dropped',
            fix: 'Should be dropped.',
          },
          { word: '', youDid: '', fix: '' },
        ],
      }),
    );

    expect(parsed.rubric).toEqual({
      vowels: 20,
      consonantsAndNonRhoticity: 15,
      stressAndWeakForms: 16,
      linkingAndRhythm: 0,
      intonation: 18,
    });
    expect(parsed.overallScore).toBe(69);
    expect(parsed.verdict).toBe('Vowels are close; keep the final /t/ crisp.');
    expect(parsed.tips).toHaveLength(4);
    expect(parsed.tips[0]).toEqual({
      word: 'water',
      youDid: 'Flapped T sounding American',
      fix: 'Tap tongue sharply behind the top teeth.',
    });
    expect('speakerDid' in parsed.tips[0]).toBe(false);
  });

  it('sends only the user audio and transcript to Gemini and returns a saved-shape record', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeGeminiResponse([
        { text: 'internal reasoning', thought: true },
        {
          text: JSON.stringify({
            rubric: {
              vowels: 17,
              consonantsAndNonRhoticity: 16,
              stressAndWeakForms: 18,
              linkingAndRhythm: 17,
              intonation: 16,
            },
            verdict: 'Natural Modern RP with a slightly bright GOOSE vowel.',
            tips: [
              {
                word: 'move',
                youDid: 'GOOSE vowel too far forward',
                fix: 'Round lips before releasing the vowel.',
              },
            ],
          }),
        },
      ]),
    );

    const result = await analyzeFreeSpeechWithGemini({
      transcript: '  We could move it tomorrow.  ',
      audioBlob: new Blob(['mock-audio'], { type: 'audio/webm' }),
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

    const body = JSON.parse(String(init.body)) as {
      contents: Array<{
        parts: Array<{
          inlineData?: { mimeType: string; data: string };
          fileData?: unknown;
          text?: string;
        }>;
      }>;
      generationConfig: { responseMimeType: string; responseSchema: unknown };
    };
    const parts = body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[0].inlineData?.mimeType).toBe('audio/webm');
    expect(parts[0].fileData).toBeUndefined();
    expect(parts[1].text).toContain('We could move it tomorrow.');
    expect(parts[1].text).not.toContain('Attachment 2');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toEqual(FREE_SPEECH_RESPONSE_SCHEMA);

    expect(result.id).toMatch(/^fsa-/);
    expect(result.transcript).toBe('We could move it tomorrow.');
    expect(result.overallScore).toBe(84);
    expect(result.modelId).toBe('gemini-helium');
    expect(result.tips[0]).toEqual({
      word: 'move',
      youDid: 'GOOSE vowel too far forward',
      fix: 'Round lips before releasing the vowel.',
    });
    expect('clipId' in result).toBe(false);
    expect('blob' in result).toBe(false);
  });

  it('validates transcript and API key before making requests', async () => {
    await expect(
      analyzeFreeSpeechWithGemini({
        transcript: '   ',
        audioBlob: new Blob(['audio'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'test-key',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSCRIPT' });

    await expect(
      analyzeFreeSpeechWithGemini({
        transcript: 'Hello there.',
        audioBlob: new Blob(['audio'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: '',
      }),
    ).rejects.toMatchObject({ code: 'MISSING_API_KEY', shouldPromptApiKey: true });
  });

  it('uses the small Flash-Lite model, same API key, and plain verbatim transcription', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeGeminiResponse([
        { text: 'hidden thought', thought: true },
        { text: '```text\n"I was gonna say, it’s really good."\n```' },
      ]),
    );

    const transcript = await transcribeAudioWithGemini({
      audioBlob: new Blob(['mock-audio'], { type: 'audio/webm' }),
      audioMimeType: 'audio/webm;codecs=opus',
      apiKey: 'same-key-456',
      modelId: DEFAULT_GEMINI_TRANSCRIPTION_MODEL,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_TRANSCRIPTION_MODEL}:generateContent`,
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('same-key-456');

    const body = JSON.parse(String(init.body)) as {
      contents: Array<{
        parts: Array<{
          inlineData?: { mimeType: string; data: string };
          text?: string;
        }>;
      }>;
      generationConfig: { temperature: number; responseMimeType: string };
    };
    const parts = body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[0].inlineData?.mimeType).toBe('audio/webm');
    expect(parts[1].text).toBe(TRANSCRIPTION_PROMPT);
    expect(parts[1].text).toContain('verbatim');
    expect(body.generationConfig.temperature).toBe(0);
    expect(body.generationConfig.responseMimeType).toBe('text/plain');

    expect(transcript).toBe('I was gonna say, it’s really good.');
    expect(getTranscriptionModelId()).toBeTruthy();
    expect(cleanTranscriptionText('  “Hello   there”  ')).toBe('Hello there');
  });

  it('reports empty or unintelligible transcription as NO_SPEECH', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeGeminiResponse([{ text: '   ' }]));

    await expect(
      transcribeAudioWithGemini({
        audioBlob: new Blob(['mock-audio'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'test-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'NO_SPEECH' });

    await expect(
      transcribeAudioWithGemini({
        audioBlob: new Blob(['mock-audio'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: '',
      }),
    ).rejects.toBeInstanceOf(GeminiAnalysisError);
  });

  it('maps Gemini auth failures to typed API key errors for transcription', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), {
        status: 400,
      }),
    );

    await expect(
      transcribeAudioWithGemini({
        audioBlob: new Blob(['mock-audio'], { type: 'audio/webm' }),
        audioMimeType: 'audio/webm',
        apiKey: 'bad-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_API_KEY', shouldPromptApiKey: true });
  });
});
