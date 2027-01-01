import {
  type Gap,
  isLook,
  type Kept,
  type Look,
  type Part,
  sameThing,
  type Seen,
  whatChanged,
} from './seen';

const DAY_MS = 24 * 60 * 60_000;
const MAX_BYTES = 64_000_000;
/** What one more mention of a part that is there already costs. */
const MENTION_BYTES = 8;

function isSameFocus(last: Look, next: Look): boolean {
  const index = last.parts.findIndex((part) => part.hasFocus);
  if (index !== next.parts.findIndex((part) => part.hasFocus)) return false;
  const [before, after] = [last.parts[index], next.parts[index]];
  return !before || !after || sameThing(before, after);
}

function saysNothingNew(last: Seen, next: Seen): boolean {
  if (!isLook(last) || !isLook(next))
    return !isLook(last) && !isLook(next) && last.gap === next.gap;
  if (last.window !== next.window || last.where.site !== next.where.site) return false;
  const { came, went } = whatChanged(last, next);
  return came.length + went.length === 0 && isSameFocus(last, next);
}

/** Holds each different part once, as a long page is mostly the same from one look to the next. */
function createParts() {
  const held = new Map<string, { part: Part; uses: number }>();
  let bytes = 0;
  // The text is there twice, in the key and in the part, at up to two bytes a character.
  const cost = (key: string) => key.length * 4;
  return {
    bytes: () => bytes,
    hold: (part: Part): Part => {
      const key = JSON.stringify(part);
      const entry = held.get(key) ?? { part, uses: 0 };
      if (entry.uses === 0) bytes += cost(key);
      bytes += MENTION_BYTES;
      entry.uses++;
      held.set(key, entry);
      return entry.part;
    },
    release: (part: Part): void => {
      const key = JSON.stringify(part);
      const entry = held.get(key);
      if (!entry) return;
      bytes -= MENTION_BYTES;
      entry.uses--;
      if (entry.uses > 0) return;
      bytes -= cost(key);
      held.delete(key);
    },
  };
}

/** What was seen, for a day at most and never on disk. Each entry holds until the next one.
 * Work out everything else from `all()` each time, so that nothing outlives what it came from, and
 * do so again after `onOld`: something got too old by itself. */
export function createMemory(now: () => number, onOld: () => void = () => {}) {
  const parts = createParts();
  let kept: Kept[] = [];
  let nextId = 1;
  let timer: NodeJS.Timeout | undefined;

  function release(entries: Kept[]): void {
    for (const entry of entries) if (isLook(entry)) entry.parts.forEach(parts.release);
  }

  /** An entry gets old from when the next one took its place, so what is in front stays. */
  function dropOld(): void {
    let first = 0;
    for (let next = kept[1]; next; next = kept[first + 1]) {
      if (next.at >= now() - DAY_MS && parts.bytes() <= MAX_BYTES) break;
      release(kept.slice(first, ++first));
    }
    if (first > 0) kept = kept.slice(first);
    clearTimeout(timer);
    const next = kept[1];
    const wait = next && Math.max(next.at + DAY_MS + 1 - now(), 1);
    if (wait) timer = setTimeout(() => void (dropOld(), onOld()), wait).unref();
  }

  /** False when it says nothing new, and isn't kept. */
  function add(seen: Seen): boolean {
    const last = kept.at(-1);
    if (last ? saysNothingNew(last, seen) : !isLook(seen)) return false;
    // The clock may have been set back, and a watcher may be wrong about the time.
    const at = Math.max(Math.min(seen.at, now()), last?.at ?? 0);
    const id = nextId++;
    kept.push(
      isLook(seen) ? { ...seen, at, id, parts: seen.parts.map(parts.hold) } : { ...seen, at, id },
    );
    dropOld();
    return true;
  }

  /** Leaves a gap where something was, so what came before doesn't seem to go on. */
  function forget(why: Gap['gap'], isGone: (look: Look, until: number) => boolean): void {
    const before = kept;
    kept = [];
    for (const [index, entry] of before.entries()) {
      const until = before[index + 1]?.at ?? now();
      const isForgotten = isLook(entry) && isGone(entry, until);
      if (isForgotten) release([entry]);
      const gap: Gap & { id: number } = { at: entry.at, id: entry.id, gap: why };
      const next = isForgotten ? gap : entry;
      const last = kept.at(-1);
      // Two looks that are the same now had something between them: both stay.
      if (isLook(next) || !last || isLook(last) || last.gap !== next.gap) kept.push(next);
    }
  }

  return {
    add,
    all: (): Kept[] => {
      dropOld();
      return [...kept];
    },
    /** Also what was already on the screen when that time began. */
    forgetSince: (since: number): void => forget('forgotten', (_, until) => until >= since),
    /** What it may no longer read counts as never read, so the rest of the day keeps its sense. */
    forgetWhere: (isGone: (look: Look) => boolean): void => forget('not allowed', isGone),
    clear: (): void => {
      release(kept);
      kept = [];
    },
  };
}
