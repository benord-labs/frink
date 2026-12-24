import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import {
  type DownloadControl,
  downloadPercent,
  downloadText,
  megabytes,
} from '@/lib/voice/download';
import type { DownloadState } from '../../../../../../shared/types/voice';

function describe(state: DownloadState): string {
  switch (state.kind) {
    case 'missing':
      return 'Not downloaded yet.';
    case 'downloading':
      return downloadText(state);
    case 'ready':
      return `Downloaded and ready. Uses ${megabytes(state.size)} on this computer.`;
    default:
      return state.reason;
  }
}

function DownloadProgress({ name, percent }: { name: string; percent: number }): ReactElement {
  return (
    <div
      role="progressbar"
      aria-label={`${name} download`}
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

type Props = DownloadControl & { name: string };

/** A one-time download: start, follow, cancel or remove it. */
export function DownloadRow(props: Props): ReactElement | null {
  const { name, state, busy } = props;
  if (!state) return null;
  const action = {
    missing: { label: 'Download', run: props.download },
    failed: { label: 'Try again', run: props.download },
    downloading: { label: 'Cancel', run: props.cancel },
    ready: { label: 'Remove', run: props.remove },
    unsupported: null,
  }[state.kind];
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p role={state.kind === 'failed' ? 'alert' : undefined} className="min-w-0 text-sm">
          {describe(state)}
        </p>
        {action && (
          <Button
            variant="secondary"
            size="sm"
            className="text-xs"
            disabled={busy}
            onClick={() => action.run()}
          >
            {state.kind === 'missing' ? `${action.label} ${megabytes(state.size)}` : action.label}
          </Button>
        )}
      </div>
      {state.kind === 'downloading' && (
        <DownloadProgress name={name} percent={downloadPercent(state)} />
      )}
    </div>
  );
}
