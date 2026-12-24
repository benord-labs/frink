import { type ReactElement, useEffect } from 'react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { LOCAL_VOICE_CHANGED, type DownloadState } from '../../../../../../shared/types/voice';
import { DownloadRow } from '../DownloadRow';

/** The natural voice's download, which main reports as it moves. */
export function LocalVoice(): ReactElement {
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
        // SAFETY: main sends only DownloadState on this channel.
        const next = data as DownloadState;
        utils.voice.localState.setData(undefined, next);
        if (next.kind === 'ready') void utils.voice.voices.invalidate();
      }),
    [utils],
  );

  return (
    <DownloadRow
      name="Natural voice"
      state={state}
      busy={download.isPending || remove.isPending}
      download={download.mutate}
      cancel={cancel.mutate}
      remove={remove.mutate}
    />
  );
}
