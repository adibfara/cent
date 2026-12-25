let readyAudio: HTMLAudioElement | null = null;

/**
 * Plays the short completion chime once a lesson-card evaluation succeeds.
 * Playback failures (for example, browser autoplay restrictions) are ignored
 * because the sound is a non-critical enhancement.
 */
export function playReadySound(): void {
  if (typeof Audio === 'undefined') return;

  if (!readyAudio) {
    readyAudio = new Audio(`${import.meta.env.BASE_URL}ready.mp3`);
    readyAudio.preload = 'auto';
  }

  try {
    readyAudio.currentTime = 0;
  } catch {
    // The clip can still play from its default position before metadata loads.
  }

  try {
    const playback = readyAudio.play();
    if (playback && typeof playback.catch === 'function') {
      void playback.catch(() => {});
    }
  } catch {
    // Ignore playback errors; the evaluation result is still shown normally.
  }
}
