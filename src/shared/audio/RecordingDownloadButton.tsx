import { Download } from 'lucide-react';
import { Button } from '../ui/Button';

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
    <Button
      variant="secondary"
      size="sm"
      aria-label="Download recording"
      title={enabled ? 'Download recording' : 'Record a take to enable download'}
      disabled={!enabled}
      onClick={() => downloadRecording({ url: url ?? null, blob, mimeType })}
      className={`px-2 shrink-0 ${className}`}
    >
      <Download className="w-3.5 h-3.5" />
    </Button>
  );
}
