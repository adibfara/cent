import { describe, expect, it } from 'vitest';
import {
  convertRecordingToMp3,
  encodeAudioBufferToMp3,
} from '../shared/audio/mp3Encoder';

function fakeAudioBuffer(options: {
  sampleRate?: number;
  durationSec?: number;
  channels?: number;
}): AudioBuffer {
  const sampleRate = options.sampleRate ?? 44100;
  const length = Math.max(
    1,
    Math.round((options.durationSec ?? 0.1) * sampleRate),
  );
  const channelData = Array.from(
    { length: options.channels ?? 1 },
    (_, ch) => {
      const data = new Float32Array(length);
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.sin((2 * Math.PI * (220 + ch * 55) * i) / sampleRate) * 0.25;
      }
      return data;
    },
  );
  return {
    numberOfChannels: channelData.length,
    sampleRate,
    length,
    duration: length / sampleRate,
    getChannelData: (channel: number) => channelData[channel],
  } as unknown as AudioBuffer;
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('mp3Encoder', () => {
  it('encodes a mono audio buffer to an MP3 blob', async () => {
    const blob = await encodeAudioBufferToMp3(fakeAudioBuffer({ durationSec: 0.2 }));
    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBeGreaterThan(100);
    const bytes = new Uint8Array(await readBlob(blob));
    // MPEG audio frame sync (11 set bits) starts the stream.
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1] & 0xe0).toBe(0xe0);
  });

  it('encodes a stereo audio buffer to an MP3 blob', async () => {
    const blob = await encodeAudioBufferToMp3(
      fakeAudioBuffer({ durationSec: 0.1, channels: 2 }),
    );
    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBeGreaterThan(100);
  });

  it('passes through blobs that are already MP3', async () => {
    const existing = new Blob(['already-mp3'], { type: 'audio/mpeg' });
    const result = await convertRecordingToMp3(existing, 'audio/mpeg');
    expect(result).toBe(existing);
  });
});
