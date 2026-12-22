import { describe, expect, it } from 'vitest';
import {
  buildClipQueue,
  createInitialSrs,
  resolveClipQueueByIds,
} from '../core/srs/scheduler';
import type { LoggedSlip, VideoClip } from '../core/types/entities';
import type { FeatureTag } from '../core/types/taxonomy';

function makeClip(
  id: string,
  primaryFeat: FeatureTag,
  opts: { transcript?: string; practiced?: boolean } = {},
): VideoClip {
  const srs = createInitialSrs(0);
  if (opts.practiced) {
    srs.repetitions = 1;
    srs.history = [{ at: 1, rating: 'clean' }];
  }
  return {
    id,
    source: 'transcript',
    videoUrl: 'https://youtube.com/watch?v=test',
    startSec: 0,
    endSec: 1,
    transcript: opts.transcript ?? `clip ${id}`,
    primaryFeat,
    srs,
    createdAt: 0,
    updatedAt: 0,
  };
}

function practicedClips(feat: FeatureTag, count: number): VideoClip[] {
  return Array.from({ length: count }, (_, i) =>
    makeClip(`${feat}-practiced-${i}`, feat, { practiced: true }),
  );
}

function makeSlip(id: string, word: string): LoggedSlip {
  return {
    id,
    wordOrPhrase: word,
    features: [],
    createdAt: 1,
    status: 'queued',
  };
}

describe('buildClipQueue dailyRoutine', () => {
  it('picks up to 2 slip cards with randomized matching clips', () => {
    const clips = [
      makeClip('c1', 'dark-l', { transcript: 'hello world' }),
      makeClip('c2', 'dark-l', { transcript: 'world peace' }),
      makeClip('c3', 'glottal-t', { transcript: 'world cup' }),
      makeClip('c4', 'goose-front', { transcript: 'peace talks' }),
      makeClip('c5', 'weak-forms', { transcript: 'other stuff' }),
    ];
    // rng() = 0.9 picks the last candidate rather than the first
    const queue = buildClipQueue({
      clips,
      slips: [makeSlip('s1', 'world'), makeSlip('s2', 'peace'), makeSlip('s3', 'hello')],
      limit: 5,
      dailyRoutine: true,
      rng: () => 0.9,
    });

    expect(queue).toHaveLength(5);
    expect(queue[0].fromSlip?.id).toBe('s1');
    expect(queue[0].clip.id).toBe('c3');
    expect(queue[1].fromSlip?.id).toBe('s2');
    expect(queue[1].clip.id).toBe('c4');
    expect(queue.filter((q) => q.fromSlip).length).toBe(2);
  });

  it('orders remaining cards by least-practiced primary features, one random clip each', () => {
    // dark-l: 1 practiced clip, glottal-t: 2, goose-front: 3, everything else: 4+
    const clips: VideoClip[] = [
      makeClip('dark-a', 'dark-l'),
      makeClip('dark-b', 'dark-l'),
      ...practicedClips('dark-l', 1),
      makeClip('glottal-a', 'glottal-t'),
      ...practicedClips('glottal-t', 2),
      makeClip('goose-a', 'goose-front'),
      ...practicedClips('goose-front', 3),
      ...practicedClips('weak-forms', 4),
      ...practicedClips('clusters', 5),
      ...practicedClips('linking-r', 6),
      ...practicedClips('clipping', 7),
      ...practicedClips('aspiration', 8),
      ...practicedClips('trap-a', 9),
      ...practicedClips('thought-cure', 10),
    ];

    const queue = buildClipQueue({
      clips,
      slips: [],
      limit: 5,
      dailyRoutine: true,
      rng: () => 0,
    });

    expect(queue.map((q) => q.clip.primaryFeat)).toEqual([
      'dark-l',
      'glottal-t',
      'goose-front',
      'weak-forms',
      'clusters',
    ]);
    expect(queue[0].clip.id).toBe('dark-a');
    expect(queue[1].clip.id).toBe('glottal-a');
    expect(queue[2].clip.id).toBe('goose-a');
  });

  it('never duplicates a clip between slip cards and least-practiced cards', () => {
    const clips = [
      makeClip('only-dark', 'dark-l', { transcript: 'world' }),
      makeClip('only-glottal', 'glottal-t', { transcript: 'other' }),
      makeClip('only-goose', 'goose-front', { transcript: 'more' }),
      makeClip('other-w', 'weak-forms', { transcript: 'x', practiced: true }),
      makeClip('other-c', 'clusters', { transcript: 'y', practiced: true }),
    ];

    const queue = buildClipQueue({
      clips,
      slips: [makeSlip('s1', 'world')],
      limit: 5,
      dailyRoutine: true,
      rng: () => 0,
    });

    expect(queue).toHaveLength(5);
    expect(new Set(queue.map((q) => q.clip.id)).size).toBe(queue.length);
    expect(queue[0].fromSlip?.id).toBe('s1');
    expect(queue[0].clip.id).toBe('only-dark');
  });
});

describe('resolveClipQueueByIds', () => {
  it('rebuilds the pinned order and restores matching slip labels', () => {
    const clips = [
      makeClip('c1', 'dark-l', { transcript: 'hello world' }),
      makeClip('c2', 'glottal-t', { transcript: 'world peace' }),
    ];
    const queue = resolveClipQueueByIds({
      ids: ['c2', 'c1'],
      clips,
      slips: [makeSlip('s1', 'world')],
    });

    expect(queue?.map((q) => q.clip.id)).toEqual(['c2', 'c1']);
    expect(queue?.[0].fromSlip?.id).toBe('s1');
    expect(queue?.[1].fromSlip?.id).toBe('s1');
  });

  it('returns null for unknown or duplicate ids', () => {
    const clips = [makeClip('c1', 'dark-l')];
    expect(resolveClipQueueByIds({ ids: ['missing'], clips, slips: [] })).toBeNull();
    expect(resolveClipQueueByIds({ ids: ['c1', 'c1'], clips, slips: [] })).toBeNull();
    expect(resolveClipQueueByIds({ ids: [], clips, slips: [] })).toBeNull();
  });
});
