export const SUCCESS_SOUND_MIN_SCORE = 90;

const cachedAudio = new Map<string, HTMLAudioElement>();

function playSoundFile(filename: string): void {
  if (typeof Audio === 'undefined') return;

  let audio = cachedAudio.get(filename);
  if (!audio) {
    audio = new Audio(`${import.meta.env.BASE_URL}${filename}`);
    audio.preload = 'auto';
    cachedAudio.set(filename, audio);
  }

  try {
    audio.currentTime = 0;
  } catch {
    // The clip can still play from its default position before metadata loads.
  }

  try {
    const playback = audio.play();
    if (playback && typeof playback.catch === 'function') {
      void playback.catch(() => {});
    }
  } catch {
    // Ignore playback errors; the evaluation result is still shown normally.
  }
}

/**
 * Plays the short completion chime once a lesson-card evaluation succeeds.
 * Playback failures (for example, browser autoplay restrictions) are ignored
 * because the sound is a non-critical enhancement.
 */
export function playReadySound(): void {
  playSoundFile('ready.mp3');
}

/**
 * Plays the celebratory chime when a lesson-card evaluation scores >= 90.
 */
export function playSuccessSound(): void {
  playSoundFile('success.mp3');
}
