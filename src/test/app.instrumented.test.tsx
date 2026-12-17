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
    expect(screen.getByText(new RegExp(`${transcriptCount} clips`))).toBeInTheDocument();
    expect(screen.getByLabelText(/Recent 28-day consistency heatmap/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /5m Express/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /10m Standard/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start 5-Card Sprint/i })).toBeInTheDocument();

    // No hardcoded starter clips in IndexedDB
    expect(await db.videoClips.count()).toBe(0);
  });

  it('2. Blind Attempt → Speech Tab Reveal switches modes/lenses, edits text inline, opens word popover, and scores ONLY primaryFeat', async () => {
    const user = userEvent.setup();
    renderApp(['/session?mode=sprint&clipId=rlmVxrq-3Go_69_77']);

    // Step 1: Blind Attempt shows plain text only — no IPA, no highlights, no feature spoiler, no rating buttons
    expect(await screen.findByText(/Step 1 · Blind Attempt/i)).toBeInTheDocument();
    expect(screen.getByText(/You've got tall jumps/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/IPA transcription/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Clean$/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Single-Feature Lens/i)).not.toBeInTheDocument();

    // Press Space to reveal
    await user.keyboard(' ');

    // Step 2: Reveal & Compare shows Speech Tab (no stitched sentence-level IPA line)
    expect(await screen.findByRole('button', { name: /0\.75x/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/IPA transcription/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /0\.85x/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1\.0x/i })).toBeInTheDocument();
    const loopBtn = screen.getByRole('button', { name: /Loop: Off/i });
    await user.click(loopBtn);
    expect(screen.getByRole('button', { name: /Loop: On/i })).toBeInTheDocument();
    expect(window.localStorage.getItem(LOOP_STORAGE_KEY)).toBe('true');
    expect(screen.getByText(/Single-Feature Lens · Pre-fortis Clipping/i)).toBeInTheDocument();
    expect(screen.getByText(/^Lens:$/i)).toBeInTheDocument();

    // Default Rhythm mode: weak forms dimmed, clipping cues shown, plain toggle switches cleanly
    expect(document.querySelectorAll('[data-weak="true"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="¦"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ɫ"]').length).toBe(0);

    // Full Cues shows all matched cues (¦, ɫ, ʔ, ʰ)
    await user.click(screen.getByRole('button', { name: /^Full Cues$/i }));
    expect(document.querySelectorAll('[data-cue="¦"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ɫ"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ʔ"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cue="ʰ"]').length).toBeGreaterThan(0);

    // Plain Lens shows normal text with only active feature's matched words highlighted
    await user.click(screen.getByRole('button', { name: /^Plain Lens$/i }));
    const marksInitial = Array.from(document.querySelectorAll('mark')).map((m) =>
      m.textContent?.toLowerCase(),
    );
    expect(marksInitial).toEqual(['fast', 'last-minute-save', 'about']);

    // Click secondary feature chip 'Dark L (ɫ)' to switch lens
    await user.click(screen.getByRole('button', { name: /Dark L \(ɫ\)/i }));
    expect(screen.getByText(/Single-Feature Lens · Dark L \(ɫ\)/i)).toBeInTheDocument();
    const marksDarkL = Array.from(document.querySelectorAll('mark')).map((m) =>
      m.textContent?.toLowerCase(),
    );
    expect(marksDarkL).toEqual(['tall']);

    // Switch back to Rhythm and verify clickable word still opens Word Inspector popover
    await user.click(screen.getByRole('button', { name: /^Rhythm$/i }));
    await user.click(screen.getByRole('button', { name: 'tall' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/\/tˈɔːl\//)).toBeInTheDocument();

    // Open full Dictionary inside the same dialog without leaving the session
    await user.click(within(dialog).getByRole('button', { name: /Open in Dictionary/i }));
    expect(await within(dialog).findByText(/Spoken Examples from Your Videos/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Modern RP \(SSB\) Breakdown/i)).toBeInTheDocument();

    // Close dialog and confirm we are still on the exact same session card
    await user.click(within(dialog).getByRole('button', { name: /Close modal/i }));
    expect(screen.getByText(/Single-Feature Lens · Dark L \(ɫ\)/i)).toBeInTheDocument();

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

    expect(await screen.findByText(/Step 1 · Blind Attempt/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Hide clip/i }));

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

  it('4. Untranscribed custom clip opens directly in Step 2', async () => {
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
      await screen.findByText(new RegExp(`Card ${i + 1} / 5`));
      const revealBtn = screen.queryByRole('button', { name: /Reveal Audio/i });
      if (revealBtn) {
        await user.click(revealBtn);
      }
      await user.click(await screen.findByRole('button', { name: /^Clean$/i }));
    }

    expect(await screen.findByText(/Session #1 Complete/i)).toBeInTheDocument();
    const prog = await db.userProgress.get('singleton');
    expect(prog?.streakCount).toBe(1);
    expect(prog?.sessionCounter).toBe(1);
  });

  it('6. Standard session runs 8 cards -> 60s Live Transfer (triggerWords pills) -> Delayed Audit', async () => {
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

    for (let i = 0; i < 8; i += 1) {
      await screen.findByText(new RegExp(`Card ${i + 1} / 8`));
      const revealBtn = screen.queryByRole('button', { name: /Reveal Audio/i });
      if (revealBtn) await user.click(revealBtn);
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
    expect(await screen.findByText(/Focused 5-Card Sprint/i)).toBeInTheDocument();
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
    await screen.findByText(/Card 1 \/ 5/);
    await user.click(screen.getByRole('button', { name: /Reveal Audio/i }));
    expect(screen.getByRole('button', { name: /Loop: On/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Clean$/i }));
    await screen.findByText(/Card 2 \/ 5/);
    await user.click(screen.getByRole('button', { name: /Reveal Audio/i }));
    expect(screen.getByRole('button', { name: /Loop: On/i })).toBeInTheDocument();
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
    expect(await screen.findByText(/Slip Buster Sprint/i)).toBeInTheDocument();
  });

  it('13. Session progress bar fills proportionally per card and shows stage labels in Standard mode', async () => {
    renderApp(['/session?mode=standard']);
    expect(await screen.findByText(/Card 1 \/ 8/i)).toBeInTheDocument();
    expect(screen.getByText('Drills')).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Audit')).toBeInTheDocument();

    const drillsBar = screen.getByRole('progressbar', { name: /Drills progress/i });
    expect(drillsBar).toHaveAttribute('aria-valuenow', '13');
    expect(drillsBar).toHaveStyle({ width: '13%' });
  });

  it('14. Renders unified top toolbar with no left sidebar aside and working + Log Slip trigger', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    const banner = await screen.findByRole('banner');
    expect(document.querySelector('aside')).toBeNull();
    expect(within(banner).getByRole('link', { name: /SSB Studio/i })).toHaveAttribute('href', '/');

    const primaryNav = within(banner).getByRole('navigation', { name: 'Primary' });
    expect(within(primaryNav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(primaryNav).getByRole('link', { name: 'Dictionary' })).toHaveAttribute(
      'href',
      '/dictionary',
    );
    expect(within(primaryNav).getByRole('link', { name: 'Quick Clipper' })).toHaveAttribute(
      'href',
      '/clipper',
    );
    expect(within(primaryNav).getByRole('link', { name: 'Library & Progress' })).toHaveAttribute(
      'href',
      '/library',
    );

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
    expect(standardRadio).toHaveAttribute('aria-checked', 'true');

    await user.click(expressRadio);
    expect(expressRadio).toHaveAttribute('aria-checked', 'true');
    expect(window.localStorage.getItem(SESSION_MODE_STORAGE_KEY)).toBe('express');

    // Re-mount app and confirm 5m Express is restored
    cleanup();
    renderApp(['/']);
    expect(await screen.findByRole('radio', { name: /5m Express/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});
