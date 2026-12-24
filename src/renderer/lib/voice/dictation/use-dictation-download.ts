import { toast } from 'sonner';
import type { DownloadState } from '../../../../shared/types/voice';
import { trpc } from '../../trpc';
import type { DownloadControl } from '../download';

/** What dictation needs downloaded once, followed while it arrives. */
export function useDictationDownload(): DownloadControl {
  const utils = trpc.useUtils();
  const { data: state } = trpc.listening.state.useQuery(undefined, {
    refetchInterval: ({ state: { data } }) => (data?.kind === 'downloading' ? 500 : false),
  });
  const options = {
    onSuccess: (next: DownloadState) => utils.listening.state.setData(undefined, next),
    onError: (error: { message: string }) => {
      toast.error(error.message);
      // A removal that failed may have deleted some of the files.
      void utils.listening.state.invalidate();
    },
  };
  const download = trpc.listening.download.useMutation(options);
  const cancel = trpc.listening.cancelDownload.useMutation(options);
  const remove = trpc.listening.remove.useMutation(options);
  return {
    state,
    busy: download.isPending || cancel.isPending || remove.isPending,
    download: () => download.mutate(),
    cancel: () => cancel.mutate(),
    remove: () => remove.mutate(),
  };
}
