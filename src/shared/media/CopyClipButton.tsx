import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

function formatClipTime(sec: number): string {
  return `${Number(sec.toFixed(1))}s`;
}

export function buildClipShareText(videoUrl: string, startSec: number, endSec: number): string {
  return [
    videoUrl,
    `Start: ${formatClipTime(startSec)}`,
    `End: ${formatClipTime(endSec)}`,
  ].join('\n');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the legacy copy path below.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

interface CopyClipButtonProps {
  videoUrl: string;
  startSec: number;
  endSec: number;
  className?: string;
}

export function CopyClipButton({
  videoUrl,
  startSec,
  endSec,
  className = '',
}: CopyClipButtonProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(buildClipShareText(videoUrl, startSec, endSec));
    if (!ok) return;
    setCopied(true);
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      aria-label="Copy clip video with start and end time"
      title={copied ? 'Copied!' : 'Copy video with start and end time'}
      onClick={() => void handleCopy()}
      className={`w-[34px] h-[32px] rounded-[8px] inline-flex items-center justify-center text-[var(--ink-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer ${className}`.trim()}
    >
      {copied ? <Check className="w-[14px] h-[14px]" /> : <Copy className="w-[14px] h-[14px]" />}
    </button>
  );
}
