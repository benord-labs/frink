import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useEffect } from 'react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { LOCAL_VOICE_CHANGED, type LocalVoiceState } from '../../../../../../shared/types/voice';

const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

function describe(state: LocalVoiceState): string {
  switch (state.kind) {
    case 'missing':
      return 'Not downloaded yet.';
    case 'downloading':
      return `Downloading: ${megabytes(state.received)} of ${megabytes(state.size)}`;
    case 'ready':
      return `Downloaded and ready. Uses ${megabytes(state.size)} on this computer.`;
    default:
      return state.reason;
  }
}

function DownloadProgress({ received, size }: { received: number; size: number }): ReactElement {
  const percent = Math.min(100, Math.round((received / size) * 100));
  return (
    <div
      role="progressbar"
      aria-label="Natural voice download"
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

/** The natural voice's download: start, follow, cancel or remove it. */
export function LocalVoice(): ReactElement | null {
  const utils = trpc.useUtils();
  const { data: state } = trpc.voice.localState.useQuery();
  const options = {
    onError: (error: { message: string }) => toast.error(error.message),
    onSettled: () => utils.voice.localState.invalidate(),
  };
  const download = trpc.voice.downloadLocal.useMutation(options);
  const cancel = trpc.voice.cancelDownload.useMutation(options);
  const remove = trpc.voice.removeLocal.useMutation(options);

  useEffect(
    () =>
      window.desktopApi.on(LOCAL_VOICE_CHANGED, (data) => {
        // SAFETY: main sends only LocalVoiceState on this channel.
        const next = data as LocalVoiceState;
        utils.voice.localState.setData(undefined, next);
        if (next.kind === 'ready') void utils.voice.voices.invalidate();
      }),
    [utils],
  );

  if (!state) return null;
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <p role={state.kind === 'failed' ? 'alert' : undefined} className="min-w-0 text-sm">
          {describe(state)}
        </p>
        {(state.kind === 'missing' || state.kind === 'failed') && (
          <Button
            variant="secondary"
            size="sm"
            className="text-xs"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            {state.kind === 'failed' ? 'Try again' : `Download ${megabytes(state.size)}`}
          </Button>
        )}
        {state.kind === 'downloading' && (
          <Button variant="secondary" size="sm" className="text-xs" onClick={() => cancel.mutate()}>
            Cancel
          </Button>
        )}
        {state.kind === 'ready' && (
          <Button
            variant="secondary"
            size="sm"
            className="text-xs"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        )}
      </div>
      {state.kind === 'downloading' && (
        <DownloadProgress received={state.received} size={state.size} />
      )}
    </div>
  );
}
