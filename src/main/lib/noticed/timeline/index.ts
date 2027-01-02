import type { Stretch } from '../../../../shared/types/noticed';
import { isLook, type Kept, type Look } from '../seen';

const MINUTE_MS = 60_000;
/** Shorter than this, a gap says nothing the owner would miss. */
const GAP_SHOWN_MS = MINUTE_MS;
/** How long after the time that was asked for still belongs to it. */
const AROUND_MS = 15 * MINUTE_MS;
const MAX_FOUND = 50;
const MAX_LINES = 3;

const GAP_WORDS: Record<Extract<Kept, { gap: unknown }>['gap'], string> = {
  off: 'It was off',
  paused: 'It was paused',
  locked: 'The Mac was locked',
  asleep: 'The Mac was asleep',
  'no permission': 'It had no permission to read',
  crashed: 'It had stopped by itself',
  'not allowed': 'A window it leaves alone',
  missed: "Something it couldn't read",
  forgotten: 'You had this forgotten',
};

const titleOf = ({ parts, where }: Look): string =>
  parts.find(({ role }) => role === 'title')?.text || where.name;

/** Each entry with how long it held. */
const withEnd = (seen: Kept[], now: number) =>
  seen.map((entry, index) => {
    const next = seen[index + 1];
    return { entry, to: next?.at ?? Math.max(now, entry.at), goesOn: !next };
  });
type Held = ReturnType<typeof withEnd>[number];

function stretch({ entry, to: end, goesOn }: Held, says: string[] = []): Stretch {
  const { id, at: from } = entry;
  const to = goesOn ? null : end;
  if (!isLook(entry)) return { id, from, to, gap: GAP_WORDS[entry.gap] };
  const { app, name, site = null } = entry.where;
  return { id, from, to, place: { app, name, site }, title: titleOf(entry), says };
}

/** When nothing was read, and why. */
export function gapsIn(seen: Kept[], now: number): Stretch[] {
  return withEnd(seen, now)
    .filter(({ entry, to }) => !isLook(entry) && to - entry.at >= GAP_SHOWN_MS)
    .map((each) => stretch(each));
}

/** What a window says, without its buttons and hints: a loose "Send" reads as if something was sent. */
const written = ({ parts }: Look) =>
  parts.filter(({ role }) => role !== 'button' && role !== 'hint');

/** The first words of a window, for who asks what was there and not where a word was. */
const firstLines = (look: Look): string[] =>
  written(look)
    .flatMap(({ role, text }) => (role === 'title' ? [] : text || []))
    .slice(0, MAX_LINES);

/** The time of day in "11:49", "11.49", "11:49am" or "3pm", in minutes; none for anything else.
 * "3:15" can be in the afternoon too, as a clock of 12 hours shows it. */
function timesIn(text: string): number[] {
  const found = /^(\d{1,2})(?:[:.]([0-5]\d))?\s*([ap]m)?$/i.exec(text.trim());
  if (!found || !(found[2] || found[3])) return [];
  const [, hour = '', minutes = '0', half] = found;
  return hoursOf(hour, half?.toLowerCase()).map((each) => each * 60 + Number(minutes));
}

function hoursOf(hour: string, half: string | undefined): number[] {
  const morning = Number(hour) % 12;
  if (half) return [half === 'pm' ? morning + 12 : morning];
  if (/^([1-9]|1[0-2])$/.test(hour)) return [morning, morning + 12];
  return Number(hour) < 24 ? [Number(hour)] : [];
}

/** That time on the last day it had come, and an hour later when the clock was set back to it. */
function lastAt(minutes: number, now: number): number[] {
  const day = new Date(now);
  day.setHours(0, minutes, 0, 0);
  if (day.getTime() > now) day.setDate(day.getDate() - 1);
  const again = new Date(day.getTime() + 60 * MINUTE_MS);
  const isTwice = again.getHours() === day.getHours() && again.getTime() <= now;
  return isTwice ? [day.getTime(), again.getTime()] : [day.getTime()];
}

/** One accent can be written in two ways that look the same. */
const plainly = (text: string): string => text.normalize('NFC').toLowerCase();

function linesWith(look: Look, words: string[]): string[] | null {
  const { name, site } = look.where;
  const lines = written(look).flatMap(({ text }) => text || []);
  const all = [name, site ?? '', ...lines].join('\n');
  if (!words.every((word) => plainly(all).includes(word))) return null;
  const isHit = (line: string) => words.some((word) => plainly(line).includes(word));
  return lines.filter(isHit).slice(0, MAX_LINES);
}

/** What was in front at a time and just after it, the latest such time first, or where words were on the screen, newest first.
 * Only what is there: it works nothing out. */
export function lookUp(seen: Kept[], now: number, query: string): Stretch[] {
  const all = withEnd(seen, now);
  const times = timesIn(query).flatMap((minutes) => lastAt(minutes, now));
  if (times.length > 0) {
    const around = times
      .sort((a, b) => b - a)
      .flatMap((from) => all.filter(({ entry, to }) => entry.at <= from + AROUND_MS && to > from));
    return [...new Set(around)]
      .slice(0, MAX_FOUND)
      .map((each) => stretch(each, isLook(each.entry) ? firstLines(each.entry) : []));
  }
  const words = plainly(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return all
    .flatMap((each) => {
      const says = isLook(each.entry) ? linesWith(each.entry, words) : null;
      return says ? [stretch(each, says)] : [];
    })
    .slice(-MAX_FOUND)
    .reverse();
}
