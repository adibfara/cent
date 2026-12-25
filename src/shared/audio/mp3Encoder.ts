import { Mp3Encoder } from '@breezystack/lamejs';

const MP3_BITRATE_KBPS = 128;
const MP3_BLOCK_SIZE = 1152;
const MP3_SAMPLE_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000,
]);
const FALLBACK_SAMPLE_RATE = 44100;

type AudioContextCtor =
  | typeof AudioContext
  | (new () => AudioContext);

function getAudioContextCtor(): AudioContextCtor | undefined {
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
  );
}

function getOfflineAudioContextCtor():
  | typeof OfflineAudioContext
  | undefined {
  return (
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext
  );
}

function isMp3Mime(mimeType?: string): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  return mime.includes('mpeg') || mime.includes('mp3');
}

function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    throw new Error('Audio decoding is not supported in this browser.');
  }

  const buffer = await blob.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    return await new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const onSuccess = (decoded: AudioBuffer) => {
        if (settled) return;
        settled = true;
        resolve(decoded);
      };
      const onError = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error('Failed to decode recording audio.'));
      };

      try {
        const maybePromise = ctx.decodeAudioData(buffer, onSuccess, onError) as
          | Promise<AudioBuffer>
          | undefined;
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(onSuccess, onError);
        }
      } catch (err) {
        onError(err);
      }
    });
  } finally {
    if (typeof ctx.close === 'function') {
      void Promise.resolve(ctx.close()).catch(() => {});
    }
  }
}

async function resampleAudioBuffer(
  buffer: AudioBuffer,
  sampleRate: number,
): Promise<AudioBuffer> {
  const OfflineCtx = getOfflineAudioContextCtor();
  if (!OfflineCtx) return buffer;

  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const length = Math.max(1, Math.ceil(buffer.duration * sampleRate));
  const offline = new OfflineCtx(channels, length, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  return await offline.startRendering();
}

/** Encode a decoded Web Audio buffer into an MP3 Blob. */
export async function encodeAudioBufferToMp3(
  buffer: AudioBuffer,
  bitrateKbps = MP3_BITRATE_KBPS,
): Promise<Blob> {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = MP3_SAMPLE_RATES.has(buffer.sampleRate)
    ? buffer.sampleRate
    : FALLBACK_SAMPLE_RATE;
  const source =
    sampleRate === buffer.sampleRate
      ? buffer
      : await resampleAudioBuffer(buffer, sampleRate);

  const left = floatToInt16(source.getChannelData(0));
  const right =
    channels === 2 ? floatToInt16(source.getChannelData(1)) : undefined;
  const encoder = new Mp3Encoder(channels, sampleRate, bitrateKbps);
  const chunks: BlobPart[] = [];

  let blockIndex = 0;
  for (let offset = 0; offset < left.length; offset += MP3_BLOCK_SIZE) {
    const leftBlock = left.subarray(offset, offset + MP3_BLOCK_SIZE);
    const encoded = right
      ? encoder.encodeBuffer(
          leftBlock,
          right.subarray(offset, offset + MP3_BLOCK_SIZE),
        )
      : encoder.encodeBuffer(leftBlock);
    if (encoded.length > 0) {
      chunks.push(new Uint8Array(encoded));
    }

    blockIndex += 1;
    // Yield periodically so long recordings do not freeze the UI.
    if (blockIndex % 64 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    chunks.push(new Uint8Array(tail));
  }

  return new Blob(chunks, { type: 'audio/mpeg' });
}

/** Convert any browser-recorded audio Blob to MP3. */
export async function convertRecordingToMp3(
  blob: Blob,
  mimeType?: string,
): Promise<Blob> {
  if (isMp3Mime(mimeType || blob.type)) {
    return blob;
  }
  const decoded = await decodeAudioBlob(blob);
  return await encodeAudioBufferToMp3(decoded);
}
