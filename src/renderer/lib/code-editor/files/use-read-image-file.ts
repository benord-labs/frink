import { trpc } from '../../trpc';

export type ImageFileRead = {
  dataUrl?: string;
  error?: { message: string };
};

/** What main says when the file isn't there (yet). */
export const IMAGE_NOT_FOUND = 'File or folder not found';
/** How often a missing image is tried again, for one the agent is still writing. */
const RETRY_MISSING_MS = 2_000;
/** A linked image counts as fresh this long, so one overwritten at the same path shows anew. */
const LINKED_FRESH_MS = 10_000;

/** Read an on-disk image as a data URL. Injected into image cards so their tests need no module mock.
 * `linked`: an image a chat message links, which may be written or rewritten after the link. */
export function useReadImageFile(
  path: string,
  { linked = false }: { linked?: boolean } = {},
): ImageFileRead {
  const { data, error } = trpc.files.readImageFile.useQuery(
    { filePath: path },
    {
      staleTime: linked ? LINKED_FRESH_MS : Number.POSITIVE_INFINITY,
      retry: false,
      refetchInterval: (query) =>
        linked && query.state.error?.message === IMAGE_NOT_FOUND ? RETRY_MISSING_MS : false,
    },
  );
  return { dataUrl: data?.dataUrl, error: error ?? undefined };
}

export type ReadImageFile = typeof useReadImageFile;
