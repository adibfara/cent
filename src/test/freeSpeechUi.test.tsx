import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_API_KEY_STORAGE_KEY,
} from '../core/ai/aiConfig';
import { db } from '../core/db/database';
import { saveFreeSpeechAnalysis } from '../core/db/actions';
import { getTranscriptClips } from '../core/transcripts/transcriptLoader';
import type { FreeSpeechAnalysisRecord } from '../core/types/entities';
import { FreeSpeechScreen } from '../features/free-speech/FreeSpeechScreen';
import { HomeScreen } from '../features/home/HomeScreen';

const aiMocks = vi.hoisted(() => ({
  transcribe: vi.fn(),
  analyze: vi.fn(),
}));

vi.mock('../core/ai/geminiTranscription', () => ({
  transcribeAudioWithGemini: aiMocks.transcribe,
}));

vi.mock('../core/ai/freeSpeechAnalyzer', () => ({
  analyzeFreeSpeechWithGemini: aiMocks.analyze,
}));

function makeAnalysis(
  overrides: Partial<FreeSpeechAnalysisRecord> = {},
): FreeSpeechAnalysisRecord {
  return {
    id: `fsa-${Math.random().toString(36).slice(2, 8)}`,
    transcript: 'We could move a game into a different medium.',
    modelId: 'gemini-helium',
    overallScore: 84,
    rubric: {
      vowels: 17,
      consonantsAndNonRhoticity: 16,
      stressAndWeakForms: 17,
      linkingAndRhythm: 17,
      intonation: 17,
    },
    verdict: 'Natural Modern RP with clear THOUGHT vowels.',
    tips: [
      {
        word: 'move',
        youDid: 'GOOSE vowel too rounded',
        fix: 'Relax lip rounding through the vowel.',
      },
    ],
    createdAt: Date.now(),
    ...overrides,
  };
}

function renderFreeSpeech() {
  return render(
    <MemoryRouter initialEntries={['/free-speech']}>
      <FreeSpeechScreen />
    </MemoryRouter>,
  );
}

async function recordTake(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Record$/i }));
  const stopButton = await screen.findByRole('button', { name: /Stop \(/i });
  await user.click(stopButton);
  expect(await screen.findByText(/Take ready/i)).toBeInTheDocument();
}

beforeEach(async () => {
  cleanup();
  window.localStorage.clear();
  aiMocks.transcribe.mockReset();
  aiMocks.analyze.mockReset();
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Free Speech entry point and flow', () => {
  it('shows the Home Quick Focused Practice row and navigates to Free Speech', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomeScreen />} />
          <Route path="/free-speech" element={<div>Free Speech destination</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Speak freely and get AI feedback on your Modern RP/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Free Speech/i }));
    expect(await screen.findByText('Free Speech destination')).toBeInTheDocument();
  });

  it('shows recording playback at all times, disabled until a take exists', async () => {
    const user = userEvent.setup();
    renderFreeSpeech();

    const playback = screen.getByLabelText('Recording playback');
    expect(playback).toBeInTheDocument();
    expect(playback).not.toHaveAttribute('src');
    expect(playback.parentElement).toHaveAttribute('aria-disabled', 'true');

    await recordTake(user);

    const enabledPlayback = screen.getByLabelText('Recording playback');
    expect(enabledPlayback).toHaveAttribute('src', 'blob:mock-object-url');
    expect(enabledPlayback.parentElement).toHaveAttribute('aria-disabled', 'false');
  });

  it('resets the page when Generate is clicked and stops any take or in-flight state', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, 'AIzaTestKey');
    aiMocks.transcribe.mockRejectedValueOnce(new Error('Transcription failed'));

    renderFreeSpeech();
    await recordTake(user);

    // Trigger an error state and a current take.
    await user.click(screen.getByRole('button', { name: /AI Transcribe/i }));
    expect(await screen.findByText('Transcription failed')).toBeInTheDocument();
    expect(screen.getByText(/Take ready/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Recording playback').parentElement).toHaveAttribute(
      'aria-disabled',
      'false',
    );

    await user.click(screen.getByRole('button', { name: /Generate random sentence/i }));

    expect(await screen.findByText('No recording yet')).toBeInTheDocument();
    expect(screen.queryByText('Transcription failed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Record$/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Recording playback').parentElement).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const generated = (screen.getByLabelText(/Free Speech transcript/i) as HTMLTextAreaElement)
      .value;
    expect(
      getTranscriptClips().some((clip) => clip.transcript?.trim() === generated),
    ).toBe(true);
  });

  it('keeps the transcript editable and focusable while recording', async () => {
    const user = userEvent.setup();
    renderFreeSpeech();

    await user.click(screen.getByRole('button', { name: /^Record$/i }));
    expect(await screen.findByRole('button', { name: /Stop \(/i })).toBeInTheDocument();

    const transcriptBox = screen.getByLabelText(/Free Speech transcript/i);
    expect(transcriptBox).not.toBeDisabled();
    await user.click(transcriptBox);
    await user.type(transcriptBox, 'Typing while recording.');
    expect(transcriptBox).toHaveValue('Typing while recording.');
    expect(transcriptBox).toHaveFocus();
  });

  it('stops an active recording when Generate is clicked', async () => {
    const user = userEvent.setup();
    renderFreeSpeech();

    await user.click(screen.getByRole('button', { name: /^Record$/i }));
    expect(await screen.findByRole('button', { name: /Stop \(/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Generate random sentence/i }));

    expect(await screen.findByRole('button', { name: /^Record$/i })).toBeInTheDocument();
    expect(screen.getByText('No recording yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Record$/i })).toBeInTheDocument();
    const generated = (screen.getByLabelText(/Free Speech transcript/i) as HTMLTextAreaElement)
      .value;
    expect(generated.length).toBeGreaterThan(0);
  });

  it('fills the transcript with a random practice sentence when Generate is clicked', async () => {
    const user = userEvent.setup();
    renderFreeSpeech();

    const transcriptBox = screen.getByLabelText(/Free Speech transcript/i);
    expect(transcriptBox).toHaveValue('');

    await user.click(screen.getByRole('button', { name: /Generate/i }));
    const firstValue = (transcriptBox as HTMLTextAreaElement).value;
    expect(
      getTranscriptClips().some((clip) => clip.transcript?.trim() === firstValue),
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: /Generate/i }));
    const secondValue = (transcriptBox as HTMLTextAreaElement).value;
    expect(secondValue).not.toBe(firstValue);
    expect(
      getTranscriptClips().some((clip) => clip.transcript?.trim() === secondValue),
    ).toBe(true);
  });

  it('shows the transcript with card-practice notation instead of helper copy', async () => {
    const user = userEvent.setup();
    renderFreeSpeech();

    expect(screen.queryByText(/Edit freely before analyzing/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Your transcript will appear here with notation/i)).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(/Free Speech transcript/i),
      'I walked to the park.',
    );

    expect(
      screen.getByRole('group', { name: 'Transcript notation mode' }),
    ).toBeInTheDocument();
    const notation = document.querySelector('[data-speech-tab-mode="rhythm"]');
    expect(notation).toBeInTheDocument();
    expect(notation?.querySelector('[data-stress]')).toBeInTheDocument();
    expect(notation?.querySelector('[data-weak="true"]')).toBeInTheDocument();

    const plainButton = screen.getByRole('button', { name: 'Plain Lens' });
    await user.click(plainButton);
    expect(plainButton).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-speech-tab-mode]')).toBeNull();

    const wordButton = screen.getByRole('button', { name: 'park' });
    await user.click(wordButton);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('records, transcribes with AI, edits the transcript, analyzes, saves history, and survives remount', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, 'AIzaTestKey');
    aiMocks.transcribe.mockResolvedValueOnce('Hello there, how are you?');
    aiMocks.analyze.mockResolvedValueOnce(
      makeAnalysis({
        transcript: 'Hello there, how are you today?',
        verdict: 'Natural Modern RP with only a small GOOSE vowel slip.',
      }),
    );

    const { unmount } = renderFreeSpeech();

    const analyzeBefore = screen.getByRole('button', { name: /AI Analyze/i });
    expect(analyzeBefore).toBeDisabled();
    expect(screen.getByRole('button', { name: /AI Transcribe/i })).toBeDisabled();

    await recordTake(user);

    // AI Analyze stays disabled until a transcript exists.
    expect(screen.getByRole('button', { name: /AI Analyze/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /AI Transcribe/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Free Speech transcript/i)).toHaveValue(
        'Hello there, how are you?',
      );
    });

    expect(aiMocks.transcribe).toHaveBeenCalledTimes(1);
    expect(aiMocks.transcribe).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'AIzaTestKey',
        audioMimeType: 'audio/webm',
        signal: expect.any(AbortSignal),
      }),
    );

    const transcriptBox = screen.getByLabelText(/Free Speech transcript/i);
    await user.clear(transcriptBox);
    await user.type(transcriptBox, 'Hello there, how are you today?');
    await user.click(screen.getByRole('button', { name: /AI Analyze/i }));

    expect(
      await screen.findByText('Natural Modern RP with only a small GOOSE vowel slip.'),
    ).toBeInTheDocument();
    expect(screen.getByText('84')).toBeInTheDocument();
    expect(screen.getByText(/You: GOOSE vowel too rounded/i)).toBeInTheDocument();
    expect(screen.getByText(/Relax lip rounding through the vowel/i)).toBeInTheDocument();
    expect(screen.queryByText(/Video:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/speakerDid/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Free Speech History/i)).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: /Free Speech score history graph/i }),
    ).toBeInTheDocument();

    expect(aiMocks.analyze).toHaveBeenCalledTimes(1);
    expect(aiMocks.analyze).toHaveBeenCalledWith(
      expect.objectContaining({
        transcript: 'Hello there, how are you today?',
        apiKey: 'AIzaTestKey',
        modelId: DEFAULT_GEMINI_MODEL,
      }),
    );

    await waitFor(async () => {
      expect(await db.freeSpeechAnalyses.count()).toBe(1);
    });
    const saved = await db.freeSpeechAnalyses.toArray();
    expect(saved[0]).toMatchObject({
      transcript: 'Hello there, how are you today?',
      overallScore: 84,
      verdict: 'Natural Modern RP with only a small GOOSE vowel slip.',
    });
    expect('blob' in saved[0]).toBe(false);
    // Audio is held in memory only; no recordings table row is created.
    expect(await db.recordings.count()).toBe(0);
    expect(await db.clipAnalyses.count()).toBe(0);
    expect(await db.clipBestScores.count()).toBe(0);

    // History persists after leaving and reopening Free Speech.
    unmount();
    renderFreeSpeech();
    expect(
      await screen.findByText('Natural Modern RP with only a small GOOSE vowel slip.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 saved attempt/i)).toBeInTheDocument();
    expect(screen.getByText(/Hello there, how are you today\?/i)).toBeInTheDocument();
  });

  it('prompts for an API key on first analysis, then auto-runs after saving', async () => {
    const user = userEvent.setup();
    aiMocks.analyze.mockResolvedValueOnce(
      makeAnalysis({ verdict: 'Analysis after key setup.' }),
    );

    renderFreeSpeech();
    await recordTake(user);
    await user.type(
      screen.getByLabelText(/Free Speech transcript/i),
      'A sentence for the first analysis.',
    );
    await user.click(screen.getByRole('button', { name: /AI Analyze/i }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(aiMocks.analyze).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Gemini API Key/i), 'AIzaFromPopup');
    await user.click(screen.getByRole('button', { name: /Save AI Settings/i }));

    expect(await screen.findByText('Analysis after key setup.')).toBeInTheDocument();
    expect(aiMocks.analyze).toHaveBeenCalledTimes(1);
    expect(aiMocks.analyze).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'AIzaFromPopup' }),
    );
    await waitFor(async () => {
      expect(await db.freeSpeechAnalyses.count()).toBe(1);
    });
  });

  it('confirms before replacing an existing transcript with AI transcription', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, 'AIzaTestKey');
    aiMocks.transcribe.mockResolvedValueOnce('Replacement sentence.');

    renderFreeSpeech();
    await recordTake(user);
    const transcriptBox = screen.getByLabelText(/Free Speech transcript/i);
    await user.type(transcriptBox, 'My hand-typed sentence.');

    await user.click(screen.getByRole('button', { name: /Re-transcribe/i }));
    expect(aiMocks.transcribe).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Replace your current transcript with an AI transcription/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Replace transcript/i }));
    await waitFor(() => {
      expect(transcriptBox).toHaveValue('Replacement sentence.');
    });
    expect(aiMocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it('shows a graph over saved attempts and pages between attempts', async () => {
    const user = userEvent.setup();
    await saveFreeSpeechAnalysis(
      makeAnalysis({
        id: 'older',
        overallScore: 70,
        verdict: 'Older Free Speech verdict.',
        rubric: {
          vowels: 14,
          consonantsAndNonRhoticity: 14,
          stressAndWeakForms: 14,
          linkingAndRhythm: 14,
          intonation: 14,
        },
        createdAt: 1_700_000_000_000,
      }),
    );
    await saveFreeSpeechAnalysis(
      makeAnalysis({
        id: 'newer',
        overallScore: 86,
        verdict: 'Newer Free Speech verdict.',
        createdAt: 1_700_000_100_000,
      }),
    );

    renderFreeSpeech();

    expect(await screen.findByText('Newer Free Speech verdict.')).toBeInTheDocument();
    expect(screen.getByText('Best 86')).toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();

    const graph = screen.getByRole('group', { name: /Free Speech score history graph/i });
    expect(graph.querySelectorAll('path').length).toBeGreaterThan(0);

    // Click the first graph point to view the older attempt.
    await user.click(screen.getByRole('button', { name: /Attempt 1: 70\/100/i }));
    expect(screen.getByText('Older Free Speech verdict.')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('70')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Newer attempt/i }));
    expect(screen.getByText('Newer Free Speech verdict.')).toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  });
});
