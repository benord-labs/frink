import { createHash } from 'node:crypto';
import { hasSentence, isPlain, readSentences } from './sentences';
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
/** The text of each piece, by its name. */
export type Pieces = ReadonlyMap<string, string>;

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Begins the name of a piece that holds the sentences of one file, such as what its tools answer. */
const TEXT = 'text ';

/** Every piece of what the source in `root` tells the bot. */
export async function readPieces(root: string, emptyFolder: string): Promise<Pieces> {
  const [chat, job] = [await readChat(root, emptyFolder), await readJob(root)];
  const told = new Map([
    ['chat', chat.prompt],
    ['job', job.prompt],
    ['job messages', job.kinds.join()],
    ...[...chat.tools, ...job.tools].map(({ name, description, inputSchema }): [string, string] => [
      `tool ${name}`,
      JSON.stringify([description, inputSchema]),
    ]),
  ]);
  // A new line in JSON is two characters, and a sentence is on one line.
  const texts = [...told.values()].map((text) => text.replaceAll('\\n', ' '));
  // As it is in a prompt, or as it is in JSON.
  const isTold = (sentence: string) =>
    isPlain(sentence) &&
    [sentence, JSON.stringify(sentence).slice(1, -1)].some((each) =>
      texts.some((text) => hasSentence(text, each)),
    );
  for (const [file, sentences] of readSentences(root)) {
    const others = sentences.filter((each) => !isTold(each));
    if (others.length > 0) told.set(TEXT + file, others.join('\n'));
  }
  return told;
}

const linesOf = (text?: string) => text?.split('\n') ?? [];

export type Change = { added: string[]; gone: string[] };

/** The lines of a piece that are new, and those that are gone. A sentence that only moved to another
 * file is neither. */
export function changeIn(piece: string, now: Pieces, base: Pieces): Change {
  const isText = piece.startsWith(TEXT);
  const linesIn = (pieces: Pieces) =>
    new Set(
      [...pieces].flatMap(([name, text]) =>
        name === piece || (isText && name.startsWith(TEXT)) ? linesOf(text) : [],
      ),
    );
  const [there, here] = [linesIn(base), linesIn(now)];
  return {
    added: linesOf(now.get(piece)).filter((line) => !there.has(line)),
    gone: linesOf(base.get(piece)).filter((line) => !here.has(line)),
  };
}

function isChanged(piece: string, now: Pieces, base: Pieces): boolean {
  if (!piece.startsWith(TEXT)) return now.get(piece) !== base.get(piece);
  const { added, gone } = changeIn(piece, now, base);
  return added.length + gone.length > 0;
}

export const changedPieces = (now: Pieces, base: Pieces): string[] =>
  [...new Set([...now.keys(), ...base.keys()])].filter((piece) => isChanged(piece, now, base));

const REMOVED = 'removed';
export const hashIn = (pieces: Pieces, piece: string): string => {
  const text = pieces.get(piece);
  return text === undefined ? REMOVED : hashOf(text);
};

/** What changed since the base and is not what was tried. What others changed is not asked about. */
export const missingProof = (now: Pieces, base: Pieces, receipt: Receipt): string[] =>
  changedPieces(now, base).filter((piece) => receipt[piece]?.hash !== hashIn(now, piece));

/** The pieces a reason is for. With more than one, each is named, so that no reason covers a change
 * nobody thought of. */
export function piecesNamed(missing: string[], only: string[] = []): string[] {
  const unknown = only.filter((piece) => !missing.includes(piece));
  if (unknown.length > 0) throw new Error(`Not waiting for a try: ${unknown.join(', ')}`);
  if (only.length > 0 || missing.length < 2) return only.length > 0 ? only : missing;
  const flags = missing.map((piece) => `--only "${piece}"`).join(' ');
  throw new Error(`More than one piece changed. Name those this reason is for: ${flags}`);
}

/** What the bot was really answered in each case, by the name of the case. */
export type Heard = ReadonlyMap<string, string>;

/** Those of `cases` in which the bot was answered with a sentence that changed: a new one now, or one that
 * is gone on the base. None when a changed sentence was in no case, as that one was not tried. */
export function casesWith(
  { added, gone }: Change,
  cases: string[],
  now: Heard,
  base: Heard,
): string[] {
  const casesOf = (sentence: string, heard: Heard) =>
    cases.filter((name) => hasSentence(heard.get(name) ?? '', sentence));
  const found = [
    ...added.map((sentence) => casesOf(sentence, now)),
    ...gone.map((sentence) => casesOf(sentence, base)),
  ];
  if (found.some(({ length }) => length === 0)) return [];
  return cases.filter((name) => found.some((each) => each.includes(name)));
}

/** What a run of every case proves of each piece, or why it proves nothing. */
export function proveEach(
  pieces: string[],
  verdicts: ReadonlyMap<string, Verdict>,
  /** Those of some cases that had all that changed in a piece that is not part of every chat. */
  thatHad: (piece: string, cases: string[]) => string[],
  reason?: string,
): Map<string, Proof> | { refused: string } {
  const named = (is: (verdict: Verdict) => boolean) =>
    [...verdicts].flatMap(([name, verdict]) => (is(verdict) ? [name] : []));
  const bad = named((verdict) => IS_BAD.has(verdict));
  if (bad.length > 0) return { refused: `not good enough: ${bad.join(', ')}` };
  const better = named((verdict) => verdict === 'better');
  const proofs = new Map<string, Proof>();
  for (const piece of pieces) {
    const shownBy = piece.startsWith(TEXT) ? thatHad(piece, better) : better;
    if (shownBy.length > 0) proofs.set(piece, { shownBy: shownBy.join(', ') });
    else if (reason) proofs.set(piece, { reason });
  }
  const unshown = pieces.filter((piece) => !proofs.has(piece));
  if (unshown.length === 0) return proofs;
  const why = 'Add a case for each changed sentence, or say why not with --reason';
  return { refused: `no case got better for all of ${unshown.join(', ')}. ${why}` };
}

/** The receipt with new proof for some pieces, in the order of their names. */
export function withProof(
  receipt: Receipt,
  now: Pieces,
  proofs: ReadonlyMap<string, Proof>,
): Receipt {
  const added = [...proofs].map(
    ([piece, proof]) => [piece, { hash: hashIn(now, piece), ...proof }] as const,
  );
  const all = [...Object.entries(receipt).filter(([piece]) => !proofs.has(piece)), ...added];
  return Object.fromEntries(all.sort(([a], [b]) => (a < b ? -1 : 1)));
}
