import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { getTranscriptClips } from '../transcripts/transcriptLoader';
import type {
  ClipSrsRecord,
  ClipTextOverrideRecord,
  HiddenClipRecord,
  VideoClip,
} from '../types/entities';

export function mergeAllClips(
  customClips: VideoClip[],
  srsRecords: ClipSrsRecord[],
  hiddenRecords: HiddenClipRecord[],
  textOverrides: ClipTextOverrideRecord[] = [],
): VideoClip[] {
  const srsMap = new Map<string, ClipSrsRecord>();
  for (const r of srsRecords) {
    srsMap.set(r.clipId, r);
  }
  const hiddenSet = new Set<string>(hiddenRecords.map((h) => h.clipId));
  const textMap = new Map<string, ClipTextOverrideRecord>();
  for (const t of textOverrides) {
    textMap.set(t.clipId, t);
  }

  const transcriptClips = getTranscriptClips();
  const transcriptIds = new Set<string>(transcriptClips.map((c) => c.id));

  const mergedTranscript: VideoClip[] = transcriptClips.map((clip) => {
    const srsRec = srsMap.get(clip.id);
    const isHidden = hiddenSet.has(clip.id);
    const textRec = textMap.get(clip.id);
    if (!srsRec && !isHidden && !textRec) return clip;
    return {
      ...clip,
      transcript: textRec ? textRec.transcript : clip.transcript,
      srs: srsRec ? srsRec.srs : clip.srs,
      updatedAt: textRec?.updatedAt ?? (srsRec ? srsRec.updatedAt : clip.updatedAt),
      hidden: isHidden,
    };
  });

  const mergedCustom: VideoClip[] = customClips
    .filter((c) => !transcriptIds.has(c.id))
    .map((clip) => {
      const srsRec = srsMap.get(clip.id);
      const isHidden = hiddenSet.has(clip.id);
      const textRec = textMap.get(clip.id);
      return {
        ...clip,
        source: clip.source ?? 'custom',
        transcript: textRec ? textRec.transcript : clip.transcript,
        srs: srsRec ? srsRec.srs : clip.srs,
        updatedAt: textRec?.updatedAt ?? (srsRec ? srsRec.updatedAt : clip.updatedAt),
        hidden: isHidden,
      };
    });

  // Custom clips first (most recent), followed by transcript clips
  const sortedCustom = [...mergedCustom].sort((a, b) => b.createdAt - a.createdAt);
  return [...sortedCustom, ...mergedTranscript];
}

export async function getAllClipsSnapshot(): Promise<VideoClip[]> {
  const [customClips, srsRecords, hiddenRecords, textOverrides] = await Promise.all([
    db.videoClips.toArray(),
    db.clipSrs.toArray(),
    db.hiddenClips.toArray(),
    db.clipTextOverrides.toArray(),
  ]);
  return mergeAllClips(customClips, srsRecords, hiddenRecords, textOverrides);
}

export function useAllClips() {
  const customClips = useLiveQuery(() => db.videoClips.toArray(), []);
  const srsRecords = useLiveQuery(() => db.clipSrs.toArray(), []);
  const hiddenRecords = useLiveQuery(() => db.hiddenClips.toArray(), []);
  const textOverrides = useLiveQuery(() => db.clipTextOverrides.toArray(), []);

  const loading =
    customClips === undefined ||
    srsRecords === undefined ||
    hiddenRecords === undefined ||
    textOverrides === undefined;

  const allClips = useMemo(
    () =>
      loading
        ? getTranscriptClips()
        : mergeAllClips(customClips, srsRecords, hiddenRecords, textOverrides),
    [loading, customClips, srsRecords, hiddenRecords, textOverrides],
  );

  const visibleClips = useMemo(
    () => allClips.filter((c) => !c.hidden),
    [allClips],
  );

  const hiddenClips = useMemo(
    () => allClips.filter((c) => Boolean(c.hidden)),
    [allClips],
  );

  return {
    allClips,
    visibleClips,
    hiddenClips,
    customClips: customClips ?? [],
    loading,
  };
}
