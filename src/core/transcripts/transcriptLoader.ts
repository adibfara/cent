import { createInitialSrs } from '../srs/scheduler';
import type { VideoClip } from '../types/entities';
import { CORE_FEATURES, type FeatureTag } from '../types/taxonomy';
import type {
  ResolvedSegment,
  TranscriptChapter,
  TranscriptFile,
} from './types';

const rawModules = import.meta.glob<TranscriptFile>(
  ['/resources/transcripts/*.json', '!/resources/transcripts/index.json'],
  { eager: true, import: 'default' },
);

let cachedFiles: TranscriptFile[] | null = null;
let cachedClips: VideoClip[] | null = null;
let cachedSegments: ResolvedSegment[] | null = null;

function isValidTranscriptFile(value: unknown): value is TranscriptFile {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.schemaVersion === 1 &&
    typeof obj.videoId === 'string' &&
    typeof obj.youtubeUrl === 'string' &&
    Array.isArray(obj.clips) &&
    Array.isArray(obj.segments)
  );
}

export function getTranscriptFiles(): TranscriptFile[] {
  if (cachedFiles) return cachedFiles;
  const files: TranscriptFile[] = [];
  for (const mod of Object.values(rawModules)) {
    if (isValidTranscriptFile(mod)) {
      files.push(mod);
    }
  }
  files.sort((a, b) => a.videoId.localeCompare(b.videoId));
  cachedFiles = files;
  return cachedFiles;
}

export function resolveChapterTitle(
  chapters: TranscriptChapter[] | undefined,
  startSec: number,
): string {
  if (!chapters || chapters.length === 0) return '';
  let resolved = '';
  for (const ch of chapters) {
    if (ch.startSec <= startSec) {
      resolved = ch.title;
    } else {
      break;
    }
  }
  return resolved || chapters[0].title || '';
}

export function getTranscriptClips(): VideoClip[] {
  if (cachedClips) return cachedClips;

  const clips: VideoClip[] = [];
  const coreSet = new Set<string>(CORE_FEATURES);

  for (const file of getTranscriptFiles()) {
    for (const raw of file.clips) {
      const secondaryFeats: FeatureTag[] = [];
      for (const [key, list] of Object.entries(raw.matches ?? {})) {
        if (
          key !== raw.primaryFeat &&
          coreSet.has(key) &&
          Array.isArray(list) &&
          list.length > 0
        ) {
          secondaryFeats.push(key as FeatureTag);
        }
      }

      clips.push({
        id: raw.id,
        source: 'transcript',
        videoUrl: file.youtubeUrl,
        videoId: file.videoId,
        startSec: raw.startSec,
        endSec: raw.endSec,
        speaker: file.speaker,
        chapter: raw.chapter || resolveChapterTitle(file.chapters, raw.startSec),
        transcript: raw.text,
        primaryFeat: raw.primaryFeat,
        secondaryFeats,
        matches: raw.matches,
        triggerWords: raw.triggerWords,
        srs: createInitialSrs(0),
        createdAt: 0,
        updatedAt: 0,
      });
    }
  }

  cachedClips = clips;
  return cachedClips;
}

export function getAllTranscriptSegments(): ResolvedSegment[] {
  if (cachedSegments) return cachedSegments;

  const out: ResolvedSegment[] = [];
  const seenRanges = new Set<string>();

  for (const file of getTranscriptFiles()) {
    for (let i = 0; i < file.segments.length; i += 1) {
      const seg = file.segments[i];
      const text = seg.text?.trim();
      if (!text) continue;
      const key = `${file.videoId}:${seg.startSec}:${seg.endSec}`;
      seenRanges.add(key);
      out.push({
        id: `seg:${file.videoId}:${seg.startSec}:${seg.endSec}:${i}`,
        videoId: file.videoId,
        youtubeUrl: file.youtubeUrl,
        speaker: file.speaker,
        chapter: resolveChapterTitle(file.chapters, seg.startSec),
        startSec: seg.startSec,
        endSec: seg.endSec,
        text,
      });
    }

    // Also include curated clips if their exact range isn't already represented
    for (const clip of file.clips) {
      const text = clip.text?.trim();
      if (!text) continue;
      const key = `${file.videoId}:${clip.startSec}:${clip.endSec}`;
      if (seenRanges.has(key)) continue;
      seenRanges.add(key);
      out.push({
        id: `clip:${clip.id}`,
        videoId: file.videoId,
        youtubeUrl: file.youtubeUrl,
        speaker: file.speaker,
        chapter: clip.chapter || resolveChapterTitle(file.chapters, clip.startSec),
        startSec: clip.startSec,
        endSec: clip.endSec,
        text,
      });
    }
  }

  cachedSegments = out;
  return cachedSegments;
}
