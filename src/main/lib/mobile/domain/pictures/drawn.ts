import { z } from 'zod';
import { readPlainFile } from '../../../fs-helpers';

/** Bigger than any picture Codex makes. */
const MAX_BYTES = 50_000_000;

/** Codex saves a picture in its own folder, and its finished step says where. */
const drawnStep = z.object({
  type: z.literal('tool-ImageGeneration'),
  toolCallId: z.string().min(1),
  state: z.literal('output-available'),
  output: z.object({ path: z.string().min(1) }),
});

type Drawn = { step: string; path: string };

/** The picture a step made; null for any other part. */
export function drawnPicture<Part>(part: Part): Drawn | null {
  const step = drawnStep.safeParse(part).data;
  return step ? { step: step.toolCallId, path: step.output.path } : null;
}

/** The bytes at `path`, which came from the transcript; null when it is a link, or no file. */
export const readDrawn = (path: string): Promise<Buffer | null> => readPlainFile(path, MAX_BYTES);
