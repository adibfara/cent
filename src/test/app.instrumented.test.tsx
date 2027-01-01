import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppContent } from '../App';
import { MAX_STORED_RECORDINGS, saveLiveRecording } from '../core/db/actions';
import { db } from '../core/db/database';
import {
  resetDictionaryCacheForTests,
  setDictionaryDataForTests,
} from '../core/dictionary/dictionaryService';
import { resetBootPromiseForTests } from '../core/seed/seedDatabase';
import { getTranscriptClips } from '../core/transcripts/transcriptLoader';
import { createInitialSrs } from '../core/srs/scheduler';
import { addDaysToKey, toLocalDateKey } from '../core/streak/streakEngine';
import { SESSION_MODE_STORAGE_KEY } from '../features/home/HomeScreen';
import { LOOP_STORAGE_KEY } from '../shared/media/useLoopPreference';
import { THEME_STORAGE_KEY, ThemeProvider } from '../theme/ThemeProvider';

function renderApp(initialEntries = ['/']) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <AppContent />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(async () => {
  cleanup();
  window.localStorage.removeItem(LOOP_STORAGE_KEY);
  window.localStorage.removeItem(SESSION_MODE_STORAGE_KEY);
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  resetBootPromiseForTests();
  resetDictionaryCacheForTests();
  setDictionaryDataForTests(
    [
      'tall\t/tˈɔːl/',
      'jumps\t/dʒˈʌmps/',
      'fast\t/fˈɑːst/',
      'about\t/ɐbˈaʊt/',
    ].join('\n'),
  );
  await db.delete();
  await db.open();
});

describe('Transcript-Driven Modern RP Trainer — Instrumented Flows', () => {
  it('1. Auto-loads generated transcript clips with zero starter seeds; Home stays lean', async () => {
    const transcriptCount = getTranscriptClips().length;
    expect(transcriptCount).toBeGreaterThan(50);

    renderApp(['/']);

    expect(await screen.findByText(/Daily Practice/i)).toBeInTheDocument();
    expect(screen.getByText(/0d streak/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Recent 28-day consistency heatmap/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /5m Express/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /10m Standard/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start 5-Card Sprint/i })).toBeInTheDocument();

    // No hardcoded starter clips in IndexedDB
    expect(await db.videoClips.count()).toBe(0);
  });

  it('2. Practice Card switches modes/lenses, edits text inline, opens word popover, and scores ONLY primaryFeat', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=sprint&clipId=rlmVxrq-3Go_69_77']);

    // Goes straight to the practice card — no blind attempt screen
    expect(await screen.findByRole('button', { name: /0\.75x/i })).toBeInTheDocument();
    expect(screen.queryByText(/Step 1 · Blind Attempt/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/IPA transcription/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /0\.85x/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1\.0x/i })).toBeInTheDocument();
    const loopBtn = screen.getByRole('button', { name: /Loop: Off/i });
    await user.click(loopBtn);
    expect(screen.getByRole('button', { name: /Loop: On/i })).toBeInTheDocument();
    expect(window.localStorage.getItem(LOOP_STORAGE_KEY)).toBe('true');
    expect(screen.getByText(/Pre-fortis Clipping/i)).toBeInTheDocument();
    expect(screen.queryByText(/Single-Feature Lens/i)).not.toBeInTheDocument();

    // Video is the first tab and default mode; Rhythm is back as the fourth tab
    const modeGroup = screen.getByRole('group', { name: /Speech Tab display mode/i });
    const modeButtons = within(modeGroup).getAllByRole('button');
    expect(modeButtons.map((b) => b.textContent)).toEqual(['Video', 'Plain', 'Cues', 'Rhythm']);
    expect(within(modeGroup).getByRole('button', { name: /^Video$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /Analyze video delivery/i })).toBeInTheDocument();
    const marksInitial = Array.from(document.querySelectorAll('mark')).map((m) =>
      m.textContent?.toLowerCase(),
    );
    expect(marksInitial).toEqual(['fast', 'last-minute-save', 'about']);

    // Cues shows all matched cues (¦, ɫ, ʔ, ʰ); the AI button stays available on every tab
    await user.click(screen.getByRole('button', { name: /^Cues$/i }));
    expect(screen.getByRole('button', { name: /Analyze video delivery/i })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-cue="¦"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ɫ"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ʔ"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ʰ"]').length).toBeGreaterThan(0);

    // Rhythm mode: weak forms dimmed, clipping cues shown
    await user.click(screen.getByRole('button', { name: /^Rhythm$/i }));
    expect(document.querySelectorAll('[data-weak="true"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="¦"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ɫ"]').length).toBe(0);

    // Plain: normal text with only active feature's matched words highlighted
    await user.click(screen.getByRole('button', { name: /^Plain$/i }));
    const marksAfterPlain = Array.from(document.querySelectorAll('mark')).map((m) =>
      m.textContent?.toLowerCase(),
    );
    expect(marksAfterPlain).toEqual(['fast', 'last-minute-save', 'about']);

    // Switch back to Video tab and verify clickable word still opens Word Inspector popover
    await user.click(screen.getByRole('button', { name: /^Video$/i }));
    await user.click(screen.getByRole('button', { name: 'tall' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/\/tˈɔːl\//)).toBeInTheDocument();

    // Open full Dictionary inside the same dialog without leaving the session
    await user.click(within(dialog).getByRole('button', { name: /Open in Dictionary/i }));
    expect(await within(dialog).findByText(/Spoken Examples from Your Videos/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Pronunciation Breakdown/i)).toBeInTheDocument();

    // Close dialog and confirm we are still on the exact same session card
    await user.click(within(dialog).getByRole('button', { name: /Close modal/i }));
    expect(screen.getByText(/Pre-fortis Clipping/i)).toBeInTheDocument();

    // Inline Edit text saves locally by clip.id
    await user.click(screen.getByRole('button', { name: /Edit text/i }));
    const editor = screen.getByLabelText(/Edit clip transcript/i);
    await user.clear(editor);
    await user.type(editor, "You've got tall jumps now.");
    await user.click(screen.getByRole('button', { name: /Save text/i }));
    expect(await db.clipTextOverrides.get('rlmVxrq-3Go_69_77')).toMatchObject({
      clipId: 'rlmVxrq-3Go_69_77',
      transcript: "You've got tall jumps now.",
    });

    // Step 3: Rate Clean -> stores SRS in clipSrs and logs ONLY primaryFeat ('clipping')
    await user.click(screen.getByRole('button', { name: /^Clean$/i }));
    expect(await screen.findByText(/Focused Sprint Complete/i)).toBeInTheDocument();

    const events = await db.ratingEvents.toArray();
    expect(events.length).toBe(1);
    expect(events[0].feature).toBe('clipping');
    expect(events[0].mode).toBe('drill');

    const srsRec = await db.clipSrs.get('rlmVxrq-3Go_69_77');
    expect(srsRec?.srs.repetitions).toBe(1);
  });

  it('3. Hide Clip persists in hiddenClips and can be unhidden in Library', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=sprint&clipId=rlmVxrq-3Go_69_77']);

    expect(await screen.findByRole('button', { name: /^Clean$/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Card actions/i }));
    await user.click(screen.getByRole('menuitem', { name: /Hide clip/i }));

    expect(await screen.findByText(/Focused Sprint Complete/i)).toBeInTheDocument();
    const hidden = await db.hiddenClips.get('rlmVxrq-3Go_69_77');
    expect(hidden).toBeDefined();

    // Navigate to Library -> Hidden Clips and unhide
    await user.click(screen.getByRole('button', { name: /Open Library/i }));
    await user.click(await screen.findByRole('button', { name: /Hidden Clips \(1\)/i }));
    expect(await screen.findByText(/You've got tall jumps/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Unhide/i }));
    await waitFor(async () => {
      expect(await db.hiddenClips.get('rlmVxrq-3Go_69_77')).toBeUndefined();
    });
  });

  it('4. Untranscribed custom clip opens directly in the practice card', async () => {
    await db.videoClips.put({
      id: 'custom-untranscribed',
      source: 'custom',
      videoUrl: 'https://www.youtube.com/watch?v=custom123',
      startSec: 2,
      endSec: 6,
      speaker: 'Custom Speaker',
      primaryFeat: 'dark-l',
      srs: createInitialSrs(0),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    renderApp(['/session?mode=sprint&clipId=custom-untranscribed']);

    expect(
      await screen.findByText(/No transcript yet — shadow directly by ear/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Step 1 · Blind Attempt/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Clean$/i })).toBeInTheDocument();
  });


  it('5. Express mode runs 5 cards and increments daily streak', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    await user.click(await screen.findByRole('radio', { name: /5m Express/i }));
    await user.click(screen.getByRole('button', { name: /Start Practice/i }));

    for (let i = 0; i < 5; i += 1) {
      await screen.findByText(new RegExp(`${i + 1} / 5`));
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }

    expect(await screen.findByText(/Session #1 Complete/i)).toBeInTheDocument();
    const prog = await db.userProgress.get('singleton');
    expect(prog?.streakCount).toBe(1);
    expect(prog?.sessionCounter).toBe(1);
  });

  it('6. Standard session runs 5 cards -> 60s Live Transfer (triggerWords pills) -> Delayed Audit', async () => {
    const user = userEvent.setup();

    await saveLiveRecording({
      id: 'rec-yesterday',
      promptText: 'Yesterday prompt',
      sessionNumber: 0,
      features: ['dark-l', 'glottal-t'],
      durationSec: 60,
      mimeType: 'audio/webm',
      blob: new Blob(['yesterday-audio'], { type: 'audio/webm' }),
      createdAt: Date.now() - 86400_000,
    });

    renderApp(['/session?mode=standard']);

    for (let i = 0; i < 5; i += 1) {
      await screen.findByText(new RegExp(`${i + 1} / 5`));
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }

    // 60-Second Live Transfer shows trigger pills from practiced clips
    expect(await screen.findByText(/60-Second Live Transfer/i)).toBeInTheDocument();
    expect(screen.getByText(/Click off Trigger Pills/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Start 60s Recording/i }));
    await user.click(await screen.findByRole('button', { name: /Save Recording/i }));

    // Delayed Audit immediately shows yesterday's recording
    expect(await screen.findByText(/Delayed Audit \(Fresh Ears\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Yesterday prompt/i)).toBeInTheDocument();

    const darkLRow = screen.getByText(/Dark L \(ɫ\)/i).closest('div')!;
    await user.click(within(darkLRow).getByRole('button', { name: /^clean$/i }));
    await user.click(screen.getByRole('button', { name: /Save Audit & Finish Session/i }));

    expect(await screen.findByText(/Session #1 Complete/i)).toBeInTheDocument();

    const liveEvents = (await db.ratingEvents.toArray()).filter((e) => e.mode === 'live');
    expect(liveEvents.length).toBe(1);
    expect(liveEvents[0].feature).toBe('dark-l');
  });

  it('7. Quick Clipper trims with +/-0.2s nudges, saves custom clip, and supports Save & Clip Another', async () => {
    const user = userEvent.setup();
    renderApp(['/clipper']);

    const urlInput = await screen.findByLabelText(/YouTube or video URL/i);
    await user.type(urlInput, 'https://www.youtube.com/watch?v=clipperTest1');

    await user.click(screen.getByRole('button', { name: /Start \+0\.2s/i }));
    await user.click(screen.getByRole('button', { name: /End -0\.2s/i }));

    const txBox = screen.getByLabelText(/Transcript/i);
    await user.type(txBox, 'Quite a cool example in the park.');

    await user.click(screen.getByRole('button', { name: /Save & Clip Another/i }));
    expect(await screen.findByText(/Ready for next clip starting at 5\.8s/i)).toBeInTheDocument();
    expect((screen.getByLabelText(/YouTube or video URL/i) as HTMLInputElement).value).toBe(
      'https://www.youtube.com/watch?v=clipperTest1',
    );

    const customClips = await db.videoClips.toArray();
    expect(customClips.length).toBe(1);
    expect(customClips[0].source).toBe('custom');
  });

  it('8. Library & Progress supports Custom Clips filter, Slip Log linking to Dictionary, and Feature Sprint launch', async () => {
    const user = userEvent.setup();
    await db.videoClips.put({
      id: 'custom-lib-1',
      source: 'custom',
      videoUrl: 'https://www.youtube.com/watch?v=abc',
      startSec: 1,
      endSec: 4,
      speaker: 'Alice',
      transcript: 'A custom clip for practice.',
      primaryFeat: 'dark-l',
      srs: createInitialSrs(0),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await db.loggedSlips.put({
      id: 'slip-test-1',
      wordOrPhrase: 'jumps',
      features: ['clusters'],
      createdAt: Date.now(),
      status: 'queued',
    });

    renderApp(['/library']);

    // Custom Clips filter
    await user.click(await screen.findByRole('button', { name: /Custom Clips \(1\)/i }));
    expect(screen.getByText(/A custom clip for practice\./i)).toBeInTheDocument();

    // Slip Log links directly to Dictionary and marks mastered
    await user.click(screen.getByRole('button', { name: /Slip Log/i }));
    const dictLink = await screen.findByRole('link', { name: /^jumps$/i });
    expect(dictLink).toHaveAttribute('href', '/dictionary?word=jumps');

    await user.click(screen.getByRole('button', { name: /Mark Mastered/i }));
    await waitFor(async () => {
      const mastered = await db.loggedSlips.where('status').equals('mastered').count();
      expect(mastered).toBe(1);
    });

    // Feature Progress clicking a feature launches Focused 5-Card Sprint
    await user.click(screen.getByRole('button', { name: /Feature Progress/i }));
    await user.click(await screen.findByRole('button', { name: /Dark L \(ɫ\)/i }));
    expect(await screen.findByRole('heading', { name: 'Practice' })).toBeInTheDocument();
  });

  it('9. Gracefully ignores orphaned clipSrs and hiddenClips for non-existent clip IDs', async () => {
    await db.clipSrs.put({
      clipId: 'deleted-video-clip-999',
      srs: createInitialSrs(Date.now()),
      updatedAt: Date.now(),
    });
    await db.hiddenClips.put({
      clipId: 'deleted-video-clip-999',
      hiddenAt: Date.now(),
    });

    renderApp(['/']);
    expect(await screen.findByText(/Daily Practice/i)).toBeInTheDocument();
  });

  it('10. Local recording FIFO cap retains at most 20 recordings in IndexedDB', async () => {
    for (let i = 0; i < MAX_STORED_RECORDINGS + 2; i += 1) {
      await saveLiveRecording({
        id: `rec-cap-${i}`,
        promptText: `Prompt ${i}`,
        features: ['dark-l'],
        durationSec: 60,
        mimeType: 'audio/webm',
        blob: new Blob([`audio-${i}`], { type: 'audio/webm' }),
        createdAt: 1000 + i,
      });
    }

    const all = await db.recordings.orderBy('createdAt').toArray();
    expect(all.length).toBe(MAX_STORED_RECORDINGS);
    expect(all[0].id).toBe('rec-cap-2');
    expect(all[all.length - 1].id).toBe(`rec-cap-${MAX_STORED_RECORDINGS + 1}`);
  });

  it('11. Loop preference is remembered across cards and new sessions', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(LOOP_STORAGE_KEY, 'true');

    renderApp(['/session?mode=express']);
    await screen.findByText(/1 \/ 5/);
    expect(await screen.findByRole('button', { name: /Loop: On/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Clean$/i }));
    await screen.findByText(/2 \/ 5/);
    expect(await screen.findByRole('button', { name: /Loop: On/i })).toBeInTheDocument();
  });

  it('12. Home heatmap and streak badge sync from dailyActivity, and Slip Buster launches directly', async () => {
    const user = userEvent.setup();
    const today = toLocalDateKey();
    const yesterday = addDaysToKey(today, -1);

    await db.dailyActivity.bulkPut([
      { date: yesterday, sessionsCompleted: 1, sprintsCompleted: 0, activeSeconds: 180 },
      { date: today, sessionsCompleted: 1, sprintsCompleted: 0, activeSeconds: 220 },
    ]);

    renderApp(['/']);

    expect(await screen.findByText(/2d streak/i)).toBeInTheDocument();
    const heatmap = screen.getByLabelText(/Recent 28-day consistency heatmap/i);
    const activeCells = Array.from(heatmap.querySelectorAll('span')).filter((el) =>
      el.getAttribute('title')?.includes('1 session'),
    );
    expect(activeCells.length).toBe(2);

    // Slip Buster is a dedicated 1-click button independent of feature/speaker dropdowns
    await user.click(screen.getByRole('button', { name: /Slip Buster \(0\)/i }));
    expect(await screen.findByRole('heading', { name: 'Practice' })).toBeInTheDocument();
  });

  it('13. Session progress bar fills proportionally per card and shows stage labels in Standard mode', async () => {
    renderApp(['/session?mode=standard']);
    expect(await screen.findByText(/1 \/ 5/i)).toBeInTheDocument();
    expect(screen.getByText('Drills')).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Audit')).toBeInTheDocument();

    const drillsBar = screen.getByRole('progressbar', { name: /Drills progress/i });
    expect(drillsBar).toHaveAttribute('aria-valuenow', '20');
    expect(drillsBar).toHaveStyle({ width: '20%' });
  });

  it('14. Renders unified top toolbar with no left sidebar aside and working + Log Slip trigger', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    const banner = await screen.findByRole('banner');
    expect(document.querySelector('aside')).toBeNull();
    expect(within(banner).getByRole('link', { name: /^Cent$/i })).toHaveAttribute('href', '/');

    const primaryNav = within(banner).getByRole('navigation', { name: 'Primary' });
    expect(within(primaryNav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(primaryNav).getByRole('link', { name: 'Dictionary' })).toHaveAttribute(
      'href',
      '/dictionary',
    );
    expect(within(primaryNav).getByRole('link', { name: 'Speak' })).toHaveAttribute(
      'href',
      '/free-speech',
    );
    expect(within(primaryNav).getByRole('link', { name: 'Library & Progress' })).toHaveAttribute(
      'href',
      '/library',
    );
    expect(within(primaryNav).queryByRole('link', { name: 'Quick Clipper' })).toBeNull();

    const clipperLink = within(banner).getByRole('link', { name: 'Quick Clipper' });
    expect(clipperLink).toHaveAttribute('href', '/clipper');
    const profileButton = within(banner).getByRole('button', { name: /Sign in for cloud sync/i });
    expect(
      clipperLink.compareDocumentPosition(profileButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(screen.getAllByRole('button', { name: /Toggle theme/i })).toHaveLength(1);
    const logSlipButtons = screen.getAllByRole('button', { name: /\+ Log Slip/i });
    expect(logSlipButtons).toHaveLength(1);

    await user.click(logSlipButtons[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Log a Slip')).toBeInTheDocument();
  });

  it('15. Defaults to light theme and remembers the last selected session length', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    expect(await screen.findByText(/Daily Practice/i)).toBeInTheDocument();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(screen.getByRole('button', { name: 'Toggle theme (light)' })).toBeInTheDocument();

    const expressRadio = screen.getByRole('radio', { name: /5m Express/i });
    const standardRadio = screen.getByRole('radio', { name: /10m Standard/i });
    expect(expressRadio).toHaveAttribute('aria-checked', 'true');

    await user.click(standardRadio);
    expect(standardRadio).toHaveAttribute('aria-checked', 'true');
    expect(window.localStorage.getItem(SESSION_MODE_STORAGE_KEY)).toBe('standard');

    // Re-mount app and confirm 10m Standard is restored
    cleanup();
    renderApp(['/']);
    expect(await screen.findByRole('radio', { name: /10m Standard/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('15b. Practice now button launches 5m Express', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    await user.click(await screen.findByRole('button', { name: /Practice now/i }));

    expect(await screen.findByRole('heading', { name: 'Practice' })).toBeInTheDocument();
    expect(screen.queryByText('Drills')).not.toBeInTheDocument();
  });

  it('16. Allows logging multiple slips per word, counts them, and sums queued slip counts', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    // Log "world" twice via + Log Slip modal
    await user.click((await screen.findAllByRole('button', { name: /\+ Log Slip/i }))[0]);
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Word or short phrase/i), 'world');
    await user.click(within(dialog).getByRole('button', { name: /Queue Slip/i }));
    expect(await within(dialog).findByText(/added to the front/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Log Another/i }));
    await user.type(within(dialog).getByLabelText(/Word or short phrase/i), 'world');
    await user.click(within(dialog).getByRole('button', { name: /Queue Slip/i }));
    expect(await within(dialog).findByText(/logged \(2×\)/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Done$/i }));

    // Header badge and Home slip buster count reflect 2
    const slips = await db.loggedSlips.toArray();
    expect(slips).toHaveLength(1);
    expect(slips[0].count).toBe(2);
    expect(await screen.findByRole('button', { name: /Slip Buster \(2\)/i })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText(/^2 slips$/i)).toBeInTheDocument();
  });

  it('17. ClipPracticeCard uses icon-only mic button without Replay beside recording, and Live panel plays today recording', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=standard']);

    await screen.findByText(/1 \/ 5/);

    // Grouped Record button (no "Record & Replay" text) and Replay button is removed
    expect(screen.queryByText(/Record & Replay/i)).not.toBeInTheDocument();
    const recBtn = screen.getByRole('button', { name: /^Record$/i });
    expect(recBtn.textContent?.trim()).toBe('Record');

    // Playback is always visible and disabled until a take is recorded.
    const initialAudio = document.querySelector('audio');
    expect(initialAudio).toBeInTheDocument();
    expect(initialAudio?.parentElement).toHaveAttribute('aria-disabled', 'true');

    await user.click(recBtn);
    const stopBtn = await screen.findByRole('button', { name: /Stop recording/i });
    expect(stopBtn.textContent?.trim()).toMatch(/^Stop \(\d+s\)$/);
    await user.click(stopBtn);

    // After recording, playback is enabled above grouped Record + AI Analyze bar, and no Replay button exists
    const recordedAudio = document.querySelector('audio');
    expect(recordedAudio).toBeInTheDocument();
    expect(recordedAudio?.parentElement).toHaveAttribute('aria-disabled', 'false');
    expect(recordedAudio).toHaveAttribute('src');
    expect(screen.queryByRole('button', { name: /Replay/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Record$/i })).toBeInTheDocument();

    // Complete 5 cards to enter Live step
    await user.click(screen.getByRole('button', { name: /^Clean$/i }));
    for (let i = 1; i < 5; i += 1) {
      await screen.findByText(new RegExp(`${i + 1} / 5`));
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }

    // Live panel: record -> Stop & Listen -> Today's Recording audio player appears
    expect(await screen.findByText(/60-Second Live Transfer/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Start 60s Recording/i }));
    await user.click(await screen.findByRole('button', { name: /Stop & Listen/i }));
    expect(await screen.findByText(/Today's Recording/i)).toBeInTheDocument();
    expect(document.querySelector('audio')).toBeInTheDocument();
  });

  it('18. Records card duration and renders Practice Duration chart with trading-style deltas on Home', async () => {
    const user = userEvent.setup();
    const today = toLocalDateKey();
    const yesterday = addDaysToKey(today, -1);

    await db.dailyActivity.put({
      date: yesterday,
      sessionsCompleted: 1,
      sprintsCompleted: 0,
      activeSeconds: 60,
    });

    renderApp(['/session?mode=sprint&clipId=rlmVxrq-3Go_69_77']);
    expect(await screen.findByRole('button', { name: /^Clean$/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Clean$/i }));
    expect(await screen.findByText(/Focused Sprint Complete/i)).toBeInTheDocument();

    const events = await db.ratingEvents.toArray();
    expect(events[0].durationSec).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: /Back to Home/i }));
    expect(await screen.findByText(/Practice Duration/i)).toBeInTheDocument();
    expect(screen.getByText(/7d Avg \/ Day/i)).toBeInTheDocument();
    expect(screen.getByText(/30d Avg \/ Day/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Daily practice duration line chart/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /By Card/i }));
    expect(screen.getByRole('img', { name: /Per-card practice duration line chart/i })).toBeInTheDocument();
  });

  it('19. Resumes an in-progress session from pinned URL step, card, and clip order', async () => {
    const user = userEvent.setup();
    const clipIds = getTranscriptClips()
      .slice(0, 5)
      .map((c) => c.id);

    renderApp([
      `/session?mode=standard&step=cards&card=3&q=${encodeURIComponent(clipIds.join(','))}`,
    ]);

    expect(await screen.findByText(/3 \/ 5/i)).toBeInTheDocument();
    expect(screen.queryByText(/60-Second Live Transfer/i)).not.toBeInTheDocument();

    // The card shown is the 3rd pinned clip, not a re-rolled queue's first pick.
    await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    expect(await screen.findByText(/4 \/ 5/i)).toBeInTheDocument();
    const events = await db.ratingEvents.toArray();
    expect(events).toHaveLength(1);
    expect(events[0].clipId).toBe(clipIds[2]);

    for (let i = 4; i <= 5; i += 1) {
      await screen.findByText(new RegExp(`${i} / 5`));
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }
    expect(await screen.findByText(/60-Second Live Transfer/i)).toBeInTheDocument();
  });

  it('20. Refreshing on the summary step keeps completion state without double-counting', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=express']);

    for (let i = 0; i < 5; i += 1) {
      await screen.findByText(new RegExp(`${i + 1} / 5`));
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }
    expect(await screen.findByText(/Session #1 Complete/i)).toBeInTheDocument();
    expect((await db.userProgress.get('singleton'))?.sessionCounter).toBe(1);

    cleanup();
    renderApp(['/session?mode=express&step=summary']);

    expect(await screen.findByText(/Session #1 Complete/i)).toBeInTheDocument();
    expect((await db.userProgress.get('singleton'))?.sessionCounter).toBe(1);
  });

  it('21. Focused 1-Card Sprint exposes Next in the card menu and switches to another random card', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=sprint&count=1']);

    expect(await screen.findByText(/1 \/ 1/)).toBeInTheDocument();
    await screen.findByText(/Click any word for IPA & examples/i);
    expect(screen.queryByText(/Focused 1-Card Sprint/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Exit$/i })).not.toBeInTheDocument();
    const getClipText = () =>
      screen.getByText(/Click any word for IPA & examples/i).parentElement?.previousElementSibling
        ?.textContent;
    const firstTranscript = getClipText();

    await user.click(screen.getByRole('button', { name: /Card actions/i }));
    await user.click(screen.getByRole('menuitem', { name: /^Next$/i }));

    await waitFor(() => {
      const updatedTranscript = getClipText();
      expect(updatedTranscript).toBeTruthy();
      expect(updatedTranscript).not.toBe(firstTranscript);
    });
    expect(screen.getByText(/1 \/ 1/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Card actions/i }));
    expect(screen.getByRole('menuitem', { name: /^Next$/i })).toBeInTheDocument();
  });

  it('22. Focused 1-Card Sprint advances straight to the next random card on rating without showing the finish screen', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=sprint&count=1']);

    expect(await screen.findByText(/1 \/ 1/)).toBeInTheDocument();
    await screen.findByText(/Click any word for IPA & examples/i);
    const getClipText = () =>
      screen.getByText(/Click any word for IPA & examples/i).parentElement?.previousElementSibling
        ?.textContent;
    const firstTranscript = getClipText();

    await user.click(screen.getByRole('button', { name: /^Clean$/i }));

    await waitFor(() => {
      const secondTranscript = getClipText();
      expect(secondTranscript).toBeTruthy();
      expect(secondTranscript).not.toBe(firstTranscript);
    });
    expect(screen.queryByText(/Focused Sprint Complete/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Practice Complete/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1 \/ 1/)).toBeInTheDocument();

    const secondTranscript = getClipText();
    await user.click(screen.getByRole('button', { name: /^Shaky$/i }));

    await waitFor(() => {
      const thirdTranscript = getClipText();
      expect(thirdTranscript).toBeTruthy();
      expect(thirdTranscript).not.toBe(secondTranscript);
    });
    expect(screen.queryByText(/Focused Sprint Complete/i)).not.toBeInTheDocument();

    const events = await db.ratingEvents.toArray();
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.rating)).toEqual(['clean', 'shaky']);

    const today = toLocalDateKey();
    const activity = await db.dailyActivity.get(today);
    expect(activity?.sprintsCompleted).toBe(2);
  });
});
