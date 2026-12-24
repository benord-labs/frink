import type { DownloadState } from '../../../shared/types/voice';

export type DownloadControl = {
  /** Undefined until main answers. */
  state: DownloadState | undefined;
  busy: boolean;
  download: () => void;
  cancel: () => void;
  remove: () => void;
};

export const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

type Progress = { received: number; size: number };

export const downloadText = ({ received, size }: Progress): string =>
  `Downloading: ${megabytes(received)} of ${megabytes(size)}`;

export const downloadPercent = ({ received, size }: Progress): number =>
  Math.min(100, Math.round((received / size) * 100));
