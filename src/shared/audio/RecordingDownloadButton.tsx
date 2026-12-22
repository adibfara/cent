import { Download } from 'lucide-react';

function extensionForMime(mimeType?: string): string {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('aac')) return 'aac';
  return 'webm';
}

export function downloadRecording(params: {
  url: string | null;
  blob?: Blob | null;
  mimeType?: string;
}): void {
  const { url, blob, mimeType } = params;
  if (!blob && !url) return;

  const ext = extensionForMime(mimeType || blob?.type);
  const filename = `recording.${ext}`;
  const href = blob ? URL.createObjectURL(blob) : url!;
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (blob) {
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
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

  return (
    <button
      type="button"
      aria-label="Download recording"
      title={enabled ? 'Download recording' : 'Record a take to enable download'}
      disabled={!enabled}
      onClick={() => downloadRecording({ url: url ?? null, blob, mimeType })}
      className={`w-[26px] h-[26px] shrink-0 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors ${className}`}
    >
      <Download className="w-[14px] h-[14px]" />
    </button>
  );
}
