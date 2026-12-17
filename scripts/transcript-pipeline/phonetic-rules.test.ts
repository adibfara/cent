import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BritishIpaDictionary,
  analyzeIpa,
  normalizeIpaString,
  parseIpaVariants,
} from './ipa-dictionary.ts';
import { deriveTriggerWords, detectPhoneticFeatures } from './phonetic-rules.ts';
import { processTranscript } from './clip-selector.ts';
import { runTranscriptProcessor } from '../process-transcripts.ts';
import type { RawTranscriptFile } from './types.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN_UK_PATH = path.join(REPO_ROOT, 'scripts', 'data', 'en_UK.txt');
const CUSTOM_IPA_PATH = path.join(REPO_ROOT, 'scripts', 'data', 'custom-ipa.json');

const dict = new BritishIpaDictionary({
  enUkPath: EN_UK_PATH,
  customIpaPath: CUSTOM_IPA_PATH,
  ensureCustomFile: true,
});

function detect(text: string) {
  return detectPhoneticFeatures(text, dict);
}

describe('Required Verification Tests (loaded en_UK.txt + deterministic rules)', () => {
  it('1. "let you move" and "put you at" must not match glottal-t on let or put', () => {
    const r1 = detect('let you move').detection.matches['glottal-t'] ?? [];
    const r2 = detect('put you at').detection.matches['glottal-t'] ?? [];
    expect(r1.map((w) => w.toLowerCase())).not.toContain('let');
    expect(r2.map((w) => w.toLowerCase())).not.toContain('put');
  });

  it('2. "the environment" and "the enemies" must not match weak-forms on the', () => {
    const r1 = detect('the environment').detection.matches['weak-forms'] ?? [];
    const r2 = detect('the enemies').detection.matches['weak-forms'] ?? [];
    expect(r1.map((w) => w.toLowerCase())).not.toContain('the');
    expect(r2.map((w) => w.toLowerCase())).not.toContain('the');
  });

  it('3. "What is it for?" must not match weak-forms on for', () => {
    const r = detect('What is it for?').detection.matches['weak-forms'] ?? [];
    expect(r.map((w) => w.toLowerCase())).not.toContain('for');
  });

  it('3b. "or" and "you" match weak-forms mid-clause but not clause-final', () => {
    const rOr = detect('coffee or tea').detection.matches['weak-forms'] ?? [];
    expect(rOr.map((w) => w.toLowerCase())).toContain('or');

    const rYou = detect('do you know').detection.matches['weak-forms'] ?? [];
    expect(rYou.map((w) => w.toLowerCase())).toContain('you');

    const rYouFinal = detect('is it you?').detection.matches['weak-forms'] ?? [];
    expect(rYouFinal.map((w) => w.toLowerCase())).not.toContain('you');

    const rOrFinal = detect('which or?').detection.matches['weak-forms'] ?? [];
    expect(rOrFinal.map((w) => w.toLowerCase())).not.toContain('or');
  });

  it('4. "let you move with fluidity" -> move matches goose-front; you and fluidity must not', () => {
    const r = (detect('let you move with fluidity').detection.matches['goose-front'] ?? []).map(
      (w) => w.toLowerCase(),
    );
    expect(r).toContain('move');
    expect(r).not.toContain('you');
    expect(r).not.toContain('fluidity');
  });

  it('5. "actually" matches trap-a and must not match dark-l', () => {
    const { detection } = detect('actually');
    expect((detection.matches['trap-a'] ?? []).map((w) => w.toLowerCase())).toContain('actually');
    expect((detection.matches['dark-l'] ?? []).map((w) => w.toLowerCase())).not.toContain(
      'actually',
    );
  });

  it('6. "whole simple build" all match dark-l; "feel it" must not match dark-l on feel', () => {
    const r1 = (detect('whole simple build').detection.matches['dark-l'] ?? []).map((w) =>
      w.toLowerCase(),
    );
    expect(r1).toEqual(['whole', 'simple', 'build']);

    const r2 = (detect('feel it').detection.matches['dark-l'] ?? []).map((w) => w.toLowerCase());
    expect(r2).not.toContain('feel');
  });

  it('7. "speed start skill" must not match aspiration; "platform time keep" all match aspiration', () => {
    const r1 = detect('speed start skill').detection.matches.aspiration ?? [];
    expect(r1).toEqual([]);

    const r2 = (detect('platform time keep').detection.matches.aspiration ?? []).map((w) =>
      w.toLowerCase(),
    );
    expect(r2).toEqual(['platform', 'time', 'keep']);
  });

  it('8. "for a" and "far away" match linking-r', () => {
    const r1 = (detect('for a').detection.matches['linking-r'] ?? []).map((w) => w.toLowerCase());
    const r2 = (detect('far away').detection.matches['linking-r'] ?? []).map((w) =>
      w.toLowerCase(),
    );
    expect(r1).toContain('for a');
    expect(r2).toContain('far away');
  });

  it('9. "asked worlds texts" all match clusters; "watch" must not match clusters', () => {
    const r1 = (detect('asked worlds texts').detection.matches.clusters ?? []).map((w) =>
      w.toLowerCase(),
    );
    expect(r1).toEqual(['asked', 'worlds', 'texts']);

    const r2 = detect('watch').detection.matches.clusters ?? [];
    expect(r2).toEqual([]);
  });

  it('10. "ask path can\'t" must not match trap-a (UK BATH /ɑː/)', () => {
    const r = detect("ask path can't").detection.matches['trap-a'] ?? [];
    expect(r).toEqual([]);
    // Also verify curly apostrophe normalization
    const rCurly = detect('ask path can’t').detection.matches['trap-a'] ?? [];
    expect(rCurly).toEqual([]);
  });
});

describe('Additional Phonetic Rules & Dictionary Normalization', () => {
  it('parses comma-separated IPA variants, strips tie bars, and normalizes rhotics', () => {
    expect(parseIpaVariants('/ðə, ði/')).toEqual(['ðə', 'ði']);
    expect(parseIpaVariants('/t͡ʃˈɔːk/, /t͡ʃˈɑːk/')).toEqual(['tʃˈɔːk', 'tʃˈɑːk']);
    expect(normalizeIpaString('/kəntɹˈəʊl/')).toBe('kəntrˈəʊl');
    expect(dict.lookup('the')?.variants).toEqual(['ðə', 'ði']);
    expect(analyzeIpa('tʃˈɔːk').phonemes).toEqual(['tʃ', 'ɔː', 'k']);
  });

  it('respects custom-ipa.json override priority over en_UK.txt', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accent-dict-'));
    try {
      const customPath = path.join(tmpDir, 'custom-ipa.json');
      fs.writeFileSync(
        customPath,
        JSON.stringify({
          platformer: '/ˈplætfɔːmə/',
          gmtk: '/dʒiːɛmtiːkˈeɪ/',
        }),
        'utf8',
      );
      const customDict = new BritishIpaDictionary({
        enUkPath: EN_UK_PATH,
        customIpaPath: customPath,
      });
      const res = customDict.lookup('platformer');
      expect(res?.source).toBe('custom');
      expect(res?.analysis.primaryStressedOnsets.get(2)).toEqual(['p', 'l']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles glottal-t internal codas and strict exclusions', () => {
    const matched = (
      detect('platform football fitness').detection.matches['glottal-t'] ?? []
    ).map((w) => w.toLowerCase());
    expect(matched).toEqual(['platform', 'football', 'fitness']);

    const excluded = detect('get up not at all just first asked').detection.matches['glottal-t'] ?? [];
    expect(excluded).toEqual([]);
  });

  it('handles clipping, thought-cure, aspiration control/screen, and linking-r punctuation exclusions', () => {
    const clipYes = (detect('seat keep quite make short out').detection.matches.clipping ?? []).map(
      (w) => w.toLowerCase(),
    );
    expect(clipYes).toEqual(['seat', 'keep', 'quite', 'make', 'short', 'out']);

    const clipNo = detect('seed move build').detection.matches.clipping ?? [];
    expect(clipNo).toEqual([]);

    const thoughtYes = (
      detect('thought more course sure poor talk small launch').detection.matches['thought-cure'] ??
      []
    ).map((w) => w.toLowerCase());
    expect(thoughtYes).toEqual([
      'thought',
      'more',
      'course',
      'sure',
      'poor',
      'talk',
      'small',
      'launch',
    ]);

    const thoughtNo = detect('for or your power').detection.matches['thought-cure'] ?? [];
    expect(thoughtNo).toEqual([]);

    expect(detect('control').detection.matches.aspiration).toEqual(['control']);
    expect(detect('screen').detection.matches.aspiration ?? []).toEqual([]);

    expect(detect('for, a').detection.matches['linking-r'] ?? []).toEqual([]);
    expect(detect('far - away').detection.matches['linking-r'] ?? []).toEqual([]);
    expect(detect('for the').detection.matches['linking-r'] ?? []).toEqual([]);
    expect(detect('to ask').detection.matches['weak-forms'] ?? []).toEqual([]);
  });

  it('derives 2-3 word chunks for weak-forms triggerWords and never bare function words', () => {
    const { tokens, detection } = detect(
      'I think the whole platform is at a huge advantage to build of the game.',
    );
    const triggers = deriveTriggerWords('weak-forms', tokens, detection);
    expect(triggers.length).toBeGreaterThanOrEqual(1);
    expect(triggers.length).toBeLessThanOrEqual(3);
    for (const chunk of triggers) {
      const words = chunk.split(' ');
      expect(words.length).toBeGreaterThanOrEqual(2);
      expect(words.length).toBeLessThanOrEqual(3);
      expect(chunk).toBe(chunk.toLowerCase());
    }
  });
});

describe('Sentence Merging, Noise Filtering, Selection & CLI Idempotency', () => {
  it('filters noisy segments, preserves verbatim segments, and generates deterministic clip ids', () => {
    const raw: RawTranscriptFile = {
      videoId: 'testVid123',
      youtubeUrl: 'https://www.youtube.com/watch?v=testVid123',
      name: 'Mark',
      chapters: [
        { title: 'Chapter 1: Intro', startSec: 0 },
        { title: 'Chapter 2: Core Gameplay', startSec: 20 },
      ],
      transcription: [
        { startSec: 0, text: 'Hi. Hi. Hi. Hi. Welcome to the intro chapter of this video.' },
        { startSec: 10, text: '[Music]' },
        {
          startSec: 20,
          text: 'I think the whole platform is actually quite simple to build.',
        },
        {
          startSec: 28,
          text: 'For a moment, we thought more about how to keep time on a short course.',
        },
        {
          startSec: 36,
          text: 'We asked worlds and texts to move through a huge new loop.',
        },
      ],
    };

    const res = processTranscript(raw, dict);
    expect(res.output.schemaVersion).toBe(1);
    expect(res.output.speaker).toBe('Mark');
    expect(res.output.segments).toHaveLength(5);
    expect(res.output.segments[0].text).toBe(raw.transcription[0].text);
    expect(res.output.segments[4].endSec).toBe(42); // last segment: startSec + 6

    // Intro chapter & [Music] must not appear in selected clips
    for (const clip of res.output.clips) {
      expect(clip.chapter).toBe('Chapter 2: Core Gameplay');
      expect(clip.id).toBe(`testVid123_${clip.startSec}_${clip.endSec}`);
      expect(clip.triggerWords.length).toBeGreaterThanOrEqual(1);
      expect(clip.triggerWords.length).toBeLessThanOrEqual(3);
    }
  });

  it('enforces skip-by-default, --dry-run, --force, --file, and updates index.json', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accent-cli-'));
    try {
      const inDir = path.join(tmpDir, 'original');
      const outDir = path.join(tmpDir, 'transcripts');
      fs.mkdirSync(inDir, { recursive: true });

      const sample: RawTranscriptFile = {
        videoId: 'abc123',
        youtubeUrl: 'https://www.youtube.com/watch?v=abc123',
        name: 'Mark',
        chapters: [{ title: 'Chapter 1: Main', startSec: 0 }],
        transcription: [
          {
            startSec: 0,
            text: 'I think the whole platform is actually quite simple to build.',
          },
          {
            startSec: 8,
            text: 'For a second we thought more about how to keep time on a short course.',
          },
        ],
      };

      fs.writeFileSync(path.join(inDir, 'b_video.json'), JSON.stringify(sample));
      fs.writeFileSync(
        path.join(inDir, 'a_video.json'),
        JSON.stringify({ ...sample, videoId: 'xyz999' }),
      );

      // 1. Dry run writes nothing
      const drySummary = runTranscriptProcessor({
        force: false,
        dryRun: true,
        file: null,
        inputDir: inDir,
        outputDir: outDir,
        enUkPath: EN_UK_PATH,
        customIpaPath: CUSTOM_IPA_PATH,
        silent: true,
      });
      expect(drySummary.processedFiles).toHaveLength(2);
      expect(drySummary.writtenFiles).toHaveLength(0);
      expect(fs.existsSync(outDir)).toBe(false);

      // 2. First real run generates both files & sorted index.json
      const firstRun = runTranscriptProcessor({
        force: false,
        dryRun: false,
        file: null,
        inputDir: inDir,
        outputDir: outDir,
        enUkPath: EN_UK_PATH,
        customIpaPath: CUSTOM_IPA_PATH,
        silent: true,
      });
      expect(firstRun.writtenFiles).toEqual(['a_video.json', 'b_video.json']);
      expect(firstRun.manifestUpdated).toBe(true);
      const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
      expect(manifest).toEqual(['a_video.json', 'b_video.json']);

      // 3. Second run skips existing files by default
      const secondRun = runTranscriptProcessor({
        force: false,
        dryRun: false,
        file: null,
        inputDir: inDir,
        outputDir: outDir,
        enUkPath: EN_UK_PATH,
        customIpaPath: CUSTOM_IPA_PATH,
        silent: true,
      });
      expect(secondRun.skippedFiles).toEqual(['a_video.json', 'b_video.json']);
      expect(secondRun.writtenFiles).toEqual([]);
      expect(secondRun.manifestUpdated).toBe(false);

      // 4. --file overwrites just that single file
      const singleRun = runTranscriptProcessor({
        force: false,
        dryRun: false,
        file: 'b_video.json',
        inputDir: inDir,
        outputDir: outDir,
        enUkPath: EN_UK_PATH,
        customIpaPath: CUSTOM_IPA_PATH,
        silent: true,
      });
      expect(singleRun.writtenFiles).toEqual(['b_video.json']);
      expect(singleRun.processedFiles[0].status).toBe('overwritten');

      // 5. --force overwrites all files
      const forceRun = runTranscriptProcessor({
        force: true,
        dryRun: false,
        file: null,
        inputDir: inDir,
        outputDir: outDir,
        enUkPath: EN_UK_PATH,
        customIpaPath: CUSTOM_IPA_PATH,
        silent: true,
      });
      expect(forceRun.writtenFiles).toEqual(['a_video.json', 'b_video.json']);
      expect(forceRun.processedFiles.every((r) => r.status === 'overwritten')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
