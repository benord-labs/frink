import type { Part } from '../seen';
import { isContent, isWhole, plain, type Stay, TELLING_LENGTH, textOf } from './things';
import type { Typed } from './typed';

/** The line that has each text, newest first, and what is under it up to the owner's next words.
 * A line counts for one only: what was sent twice isn't told with what is under the other. */
function onPage(typed: Typed[], { look }: Stay): Map<Typed, Part[]> {
  const lines = look.parts.filter((part) => isContent(part) && textOf(part) !== '');
  const own = new Map<number, Typed>();
  for (const each of typed) {
    const words = plain(each.text);
    const index = lines.findLastIndex((part, at) => {
      const line = textOf(part);
      const has = line === words || (words.length >= TELLING_LENGTH && line.includes(words));
      return has && !own.has(at);
    });
    if (index >= 0) own.set(index, each);
  }
  const starts = [...own.keys()].sort((a, b) => a - b);
  return new Map(starts.map((at, index) => [own.get(at)!, lines.slice(at, starts[index + 1])]));
}

const placeOf = ({ look: { where } }: Stay): string => JSON.stringify([where.app, where.site]);

/** How that looks, whatever was written and at what time. */
function traceOf({ text }: Typed, page: Part[]): string {
  const [line, ...under] = page.map(textOf);
  return JSON.stringify([line?.slice(0, line.indexOf(plain(text))), under]).replace(/\d+/g, '0');
}

/** Fewer alike can be a coincidence. */
const USUAL = 3;

type Trace = { place: string; trace: string };

/** Whether something looks the way most do in that app. */
function usualIn(all: Trace[]): (one: Trace) => boolean {
  const counts = new Map<string, number>();
  const most = new Map<string, number>();
  for (const { place, trace } of all) {
    const count = (counts.get(place + trace) ?? 0) + 1;
    counts.set(place + trace, count);
    most.set(place, Math.max(most.get(place) ?? USUAL, count));
  }
  return ({ place, trace }) => counts.get(place + trace) === most.get(place);
}

export type Gone = {
  typed: Typed;
  /** The look that tells how it stood, and what that has of it. */
  last: Stay;
  page: Part[];
  /** Only the newest tells how things stood, unless one before it went another way than most. */
  rank: 'usual' | 'odd' | 'older';
};

/** The last look that was read to the end, if there was one since the newest words left. */
function lastWhole(stays: Stay[], gone: Stay | null | undefined): Stay {
  const since = gone ? stays.slice(stays.indexOf(gone)) : stays;
  return since.findLast(({ look }) => isWhole(look)) ?? stays.at(-1)!;
}

/** What left its box in each thing, newest first. Words that weren't sent look different in any
 * language. They only get a higher place for that: when none is sent, they look alike too. */
export function goneIn(things: { typed: Typed[]; stays: Stay[] }[]): Gone[][] {
  const all = things.map(({ typed, stays }) => {
    const gone = typed.filter((each) => each.gone);
    const last = lastWhole(stays, gone[0]?.gone);
    const place = placeOf(last);
    const pages = onPage(gone, last);
    return gone.map((each, index) => {
      const page = pages.get(each) ?? [];
      const atOnce = onPage(gone.slice(index), each.gone!).get(each) ?? [];
      return {
        typed: each,
        last,
        page,
        // An answer comes under it later, and is no sign that it went another way.
        isStill: atOnce[1] !== undefined && textOf(atOnce[1]) === textOf(page[1] ?? {}),
        now: { place, trace: traceOf(each, page) },
        first: { place, trace: traceOf(each, atOnce) },
      };
    });
  });
  const isUsualNow = usualIn(all.flatMap(([newest]) => (newest ? [newest.now] : [])));
  const isUsualFirst = usualIn(all.flat().map(({ first }) => first));
  return all.map((gone) =>
    gone.map(({ isStill, now, first, ...each }, index) => {
      if (index === 0) return { ...each, rank: isUsualNow(now) ? 'usual' : 'odd' };
      return { ...each, rank: isStill && !isUsualFirst(first) ? 'odd' : 'older' };
    }),
  );
}
