import { useCallback, useEffect, useRef, useState } from 'react';

export interface RecordedTake {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  url: string;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return 'audio/webm';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? 'audio/webm';
}

export function useAudioRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastTake, setLastTake] = useState<RecordedTake | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startMsRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const cleanupStreams = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    try {
      audioCtxRef.current?.close();
    } catch {
      // ignore
    }
    audioCtxRef.current = null;
    setMicLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupStreams();
      if (lastTake?.url) URL.revokeObjectURL(lastTake.url);
    };
  }, [cleanupStreams]);

  const startRecording = useCallback(async (): Promise<boolean> => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is not supported in this browser.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = pickSupportedMimeType();
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      startMsRef.current = Date.now();
      setElapsedSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      // Optional live mic level meter via Web Audio AnalyserNode
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            setMicLevel(Math.min(1, rms * 3.5));
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // level meter is optional
      }

      recorder.start(200);
      recorderRef.current = recorder;
      setIsRecording(true);

      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startMsRef.current) / 1000));
      }, 250);

      return true;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Microphone access was denied or unavailable.',
      );
      cleanupStreams();
      return false;
    }
  }, [cleanupStreams]);

  const stopRecording = useCallback((): Promise<RecordedTake | null> => {
    return new Promise((resolve) => {
      const rec = recorderRef.current;
      if (!rec || rec.state === 'inactive') {
        cleanupStreams();
        setIsRecording(false);
        resolve(null);
        return;
      }

      rec.onstop = () => {
        const mimeType = rec.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const durationSec = Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000));
        const url = URL.createObjectURL(blob);
        const take: RecordedTake = { blob, mimeType, durationSec, url };
        setLastTake((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return take;
        });
        cleanupStreams();
        setIsRecording(false);
        resolve(take);
      };

      rec.stop();
    });
  }, [cleanupStreams]);

  const clearTake = useCallback(() => {
    setLastTake((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const resetRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      rec.ondataavailable = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    cleanupStreams();
    setLastTake((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    setIsRecording(false);
    setElapsedSec(0);
    setError(null);
  }, [cleanupStreams]);

  return {
    isRecording,
    elapsedSec,
    micLevel,
    error,
    lastTake,
    startRecording,
    stopRecording,
    clearTake,
    resetRecording,
  };
}
