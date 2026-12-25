import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { convertRecordingToMp3 } from './mp3Encoder';

async function sourceBlobFor(params: {
  url: string | null;
  blob?: Blob | null;
}): Promise<Blob> {
  const { url, blob } = params;
  if (blob) return blob;
  if (!url) throw new Error('No recording available to download.');
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Failed to load recording audio.');
  }
  return await response.blob();
}

export async function downloadRecording(params: {
  url: string | null;
  blob?: Blob | null;
  mimeType?: string;
}): Promise<void> {
  const { url, blob, mimeType } = params;
  if (!blob && !url) return;

  const source = await sourceBlobFor({ url, blob });
  const mp3Blob = await convertRecordingToMp3(source, mimeType || source.type);
  const href = URL.createObjectURL(mp3Blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = 'recording.mp3';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

interface RecordingDownloadButtonProps {
  url?: string | null;
  blob?: Blob | null;
  mimeType?: string;
  className?: string;
}

export function RecordingDownloadButton({
  url,
  blob,
  mimeType,
  className = '',
}: RecordingDownloadButtonProps) {
  const enabled = Boolean(url || blob);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [url, blob, mimeType]);

  const handleDownload = async () => {
    if (!enabled || converting) return;
    setConverting(true);
    setError(null);
    try {
      await downloadRecording({ url: url ?? null, blob, mimeType });
    } catch (err) {
      console.error('Failed to download MP3 recording:', err);
      setError('Could not convert recording to MP3. Please try again.');
    } finally {
      setConverting(false);
    }
  };

  const title = !enabled
    ? 'Record a take to enable download'
    : converting
      ? 'Converting recording to MP3…'
      : error ?? 'Download MP3';

  return (
    <button
      type="button"
      aria-label="Download MP3"
      aria-busy={converting || undefined}
      title={title}
      disabled={!enabled || converting}
      onClick={() => void handleDownload()}
      className={`h-[26px] px-2 shrink-0 rounded-[6px] inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors ${
        error ? 'text-[var(--rate-slipped)]' : ''
      } ${className}`}
    >
      {converting ? (
        <Loader2 className="w-[13px] h-[13px] animate-spin" aria-hidden="true" />
      ) : (
        <Download className="w-[13px] h-[13px]" aria-hidden="true" />
      )}
      <span>MP3</span>
    </button>
  );
}
