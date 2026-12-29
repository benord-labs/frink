import { z } from 'zod';

/** A persisted assistant part a Frink tool publishes beside its result. It holds file paths, never pixels. */
export const CHAT_ARTIFACT_PART_TYPE = 'data-chat-artifact' as const;

export type ArtifactFile = {
  /** Absolute path under userData/chat-artifacts/<subChatId>/. */
  path: string;
  width: number;
  height: number;
  bytes: number;
  mime: 'image/jpeg' | 'image/png' | 'video/webm';
};

export type PageRef = { url: string; title?: string };

/** Console and network failures shown as a footer on screenshot and proof cards. */
export type PageIssues = {
  /** At most 20 entries, text at most 300 characters. */
  console: Array<{ level: 'error' | 'warning'; text: string; source?: string }>;
  /** At most 20 entries. */
  network: Array<{ method: string; url: string; status?: number; error?: string }>;
};

export type ChatArtifact = { v: 1; id: string; createdAt: number } & (
  | {
      kind: 'screenshot';
      page: PageRef;
      view: ArtifactFile;
      full: ArtifactFile;
      issues?: PageIssues;
    }
  | {
      kind: 'proof';
      page: PageRef;
      before: ArtifactFile;
      after: ArtifactFile;
      regions: Array<{ x: number; y: number; w: number; h: number }>;
      changedPct: number;
      issues?: PageIssues;
    }
  | {
      kind: 'contact-sheet';
      page: PageRef;
      cells: Array<{ width: number; theme: 'light' | 'dark'; view: ArtifactFile }>;
    }
  // Reserved for session video; nothing publishes it yet.
  | {
      kind: 'recording';
      page: PageRef;
      file: ArtifactFile;
      durationMs: number;
      chapters: Array<{ atMs: number; label: string }>;
    }
  /** Made by a helper on another provider, or a file of the user's, so it shows no page. */
  | { kind: 'picture'; madeBy?: string; caption?: string; view: ArtifactFile }
);

export type ChatArtifactPart = {
  type: typeof CHAT_ARTIFACT_PART_TYPE;
  id: string;
  data: ChatArtifact;
};

const CHAT_ARTIFACT_KIND_LABELS: Record<ChatArtifact['kind'], string> = {
  screenshot: 'Screenshot',
  proof: 'Before and after',
  'contact-sheet': 'Screen sizes',
  recording: 'Recording',
  picture: 'Picture',
};

const artifactEnvelope = z
  .object({
    v: z.literal(1),
    id: z.string(),
    kind: z.string().refine((kind) => Object.hasOwn(CHAT_ARTIFACT_KIND_LABELS, kind)),
    page: z.object({ url: z.string() }).optional(),
  })
  .refine(({ kind, page }) => page || kind === 'picture');

/** A saved message part carrying a chat artifact; checks the envelope, which main alone writes. */
export function isChatArtifactPart(part: {
  type?: unknown;
  data?: unknown;
}): part is { type: typeof CHAT_ARTIFACT_PART_TYPE; data: ChatArtifact } {
  return part.type === CHAT_ARTIFACT_PART_TYPE && artifactEnvelope.safeParse(part.data).success;
}

/** What became of a failed request: its HTTP status, else the network error. */
export function requestOutcome(entry: PageIssues['network'][number]): string {
  return entry.status ? String(entry.status) : (entry.error ?? 'failed');
}

/** `host[:port]` of a page URL, or '' when it has none. */
export function pageHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Short name for an artifact, e.g. "Screenshot · localhost:3000", "Picture · Codex" or its caption. */
export function chatArtifactLabel(artifact: ChatArtifact): string {
  if (artifact.kind === 'picture' && artifact.caption) return artifact.caption;
  const label = CHAT_ARTIFACT_KIND_LABELS[artifact.kind];
  const from = artifact.kind === 'picture' ? artifact.madeBy : pageHost(artifact.page.url);
  return from ? `${label} · ${from}` : label;
}
