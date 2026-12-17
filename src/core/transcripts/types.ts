import type { FeatureMatches } from '../types/entities';
import type { CoreFeature } from '../types/taxonomy';

export interface TranscriptChapter {
  title: string;
  startSec: number;
}

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptClip {
  id: string;
  startSec: number;
  endSec: number;
  chapter: string;
  text: string;
  primaryFeat: CoreFeature;
  matches: FeatureMatches;
  triggerWords: string[];
}

export interface TranscriptFile {
  schemaVersion: 1;
  videoId: string;
  youtubeUrl: string;
  speaker: string;
  chapters: TranscriptChapter[];
  clips: TranscriptClip[];
  segments: TranscriptSegment[];
}

export interface ResolvedSegment {
  id: string;
  videoId: string;
  youtubeUrl: string;
  speaker: string;
  chapter: string;
  startSec: number;
  endSec: number;
  text: string;
}
