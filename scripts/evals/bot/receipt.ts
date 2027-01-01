import { createHash } from 'node:crypto';
import { readChat, readJob } from './told';
import { IS_BAD, type Verdict } from './verdict';

// The receipt says, for each piece of what the bot is told that changed, which text was tried last and
// what came of it. It holds no scores: those vary, and would clash between pull requests.

export type Proof =
  | { shownBy: string }
  /** It was tried, and no case is for it. */
  | { reason: string }
  /** It was not tried. */
  | { untried: string };
export type Receipt = Record<string, { hash: string } & Proof>;
/** A hash of each piece, by its name. */
export type Pieces = ReadonlyMap<string, string>;

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Every piece of what the source in `root` tells the bot, but for what tools answer. */
export async function readPieces(root: string, emptyFolder: string): Promise<Pieces> {
  const [chat, job] = [await readChat(root, emptyFolder), await readJob(root)];
  return new Map([
    ['chat', hashOf(chat.prompt)],
    ['job', hashOf(job.prompt)],
    ['job messages', hashOf(job.kinds.join())],
    ...[...chat.tools, ...job.tools].map(({ name, description, inputSchema }): [string, string] => [
      `tool ${name}`,
      hashOf(JSON.stringify([description, inputSchema])),
    ]),
  ]);
}

const REMOVED = 'removed';
const hashIn = (pieces: Pieces, piece: string) => pieces.get(piece) ?? REMOVED;

export const changedPieces = (now: Pieces, base: Pieces): string[] =>
  [...new Set([...now.keys(), ...base.keys()])].filter(
    (piece) => now.get(piece) !== base.get(piece),
  );

/** What changed since the base and is not what was tried. What others changed is not asked about. */
export const missingProof = (now: Pieces, base: Pieces, receipt: Receipt): string[] =>
  changedPieces(now, base).filter((piece) => receipt[piece]?.hash !== hashIn(now, piece));

/** What a run of every case proves of the pieces that changed, or why it proves nothing. */
export function proofOf(
  verdicts: ReadonlyMap<string, Verdict>,
  reason?: string,
): Proof | { refused: string } {
  const named = (is: (verdict: Verdict) => boolean) =>
    [...verdicts].flatMap(([name, verdict]) => (is(verdict) ? [name] : [])).join(', ');
  const bad = named((verdict) => IS_BAD.has(verdict));
  if (bad) return { refused: `not good enough: ${bad}` };
  const shownBy = named((verdict) => verdict === 'better');
  if (shownBy) return { shownBy };
  if (reason) return { reason };
  return { refused: 'no case got better. Add one for your change, or say why not with --reason' };
}

/** The receipt with new proof for some pieces, in the order of their names. */
export function withProof(receipt: Receipt, pieces: string[], now: Pieces, proof: Proof): Receipt {
  const added = pieces.map((piece) => [piece, { hash: hashIn(now, piece), ...proof }] as const);
  const all = [...Object.entries(receipt).filter(([piece]) => !pieces.includes(piece)), ...added];
  return Object.fromEntries(all.sort(([a], [b]) => (a < b ? -1 : 1)));
}
