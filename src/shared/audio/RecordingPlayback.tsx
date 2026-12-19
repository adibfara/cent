import type { RecordedTake } from './useAudioRecorder';

interface RecordingPlaybackProps {
  take: Pick<RecordedTake, 'url'> | null;
  className?: string;
  heightClassName?: string;
}

/** Always-visible audio player; disabled until a take exists. */
export function RecordingPlayback({
  take,
  className = '',
  heightClassName = 'h-8',
}: RecordingPlaybackProps) {
  const enabled = Boolean(take?.url);

  return (
    <div
      aria-disabled={!enabled}
      title={enabled ? 'Play your recording' : 'Record a take to enable playback'}
      className={`${enabled ? '' : 'pointer-events-none select-none opacity-45'} ${className}`}
    >
      <audio
        src={take?.url}
        controls
        aria-label="Recording playback"
        tabIndex={enabled ? undefined : -1}
        className={`w-full ${heightClassName}`}
      />
    </div>
  );
}
