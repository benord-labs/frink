import type { ReactElement } from 'react';
import { downloadPercent } from '@/lib/voice/download';

type DownloadProgressProps = { label: string; progress: Parameters<typeof downloadPercent>[0] };

/** How far a download is, as a thin quiet bar. */
export function DownloadProgress({ label, progress }: DownloadProgressProps): ReactElement {
  const percent = downloadPercent(progress);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-1 overflow-hidden rounded-full bg-foreground/10"
    >
      <div
        className="h-full bg-foreground/60 transition-[width] duration-200 motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
