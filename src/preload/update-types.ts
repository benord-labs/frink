export type UpdateInfo = {
  version: string;
  releaseDate?: string;
  releaseNotes?: string | null;
  silent?: boolean;
};

export type UpdateProgress = {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
};
