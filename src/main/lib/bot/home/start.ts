import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { botHost } from '../host';
import { readMemory } from '../store';
import { homeInstructions } from './prompt';
import type { ShownAbove } from './registry';
import { readProfile } from './store';

// A new name or standing instruction at the start makes Claude read the whole chat anew. So while the
// chat is in Claude's cache its start stays, and what changed goes with the owner's messages.

const START_KEY = 'bot.start';
/** How long Claude keeps a chat in its cache. */
const CACHE_MS = 3_600_000;
/** More than this goes into the start at once. */
const CHANGES_MAX = 1_500;

type Start = { name: string; memory: string };

const linesOf = (memory: string): string[] =>
  memory
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

function startNow(): Start {
  const db = botHost.getDatabase();
  return { name: readProfile(db).name, memory: readMemory(db) };
}

const readStart = () => getPreference<Start & { usedAt: number }>(botHost.getDatabase(), START_KEY);

/** What the start does not say yet; empty when nothing changed. */
function changesSince(start: Start, now: Start): string {
  const [before, after] = [linesOf(start.memory), linesOf(now.memory)];
  const added = after.filter((line) => !before.includes(line));
  const dropped = before.filter((line) => !after.includes(line));
  return [
    now.name !== start.name && `Your name is now ${now.name}.`,
    added.length > 0 && `New standing instructions of the owner:\n${added.join('\n')}`,
    dropped.length > 0 &&
      `No longer standing instructions, so do not follow:\n${dropped.join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** What the chat starts with, for the turn that begins now. */
export function startOfChat(): string {
  const last = readStart();
  const now = startNow();
  const usedAt = botHost.now();
  const isKept =
    last && usedAt - last.usedAt < CACHE_MS && changesSince(last, now).length <= CHANGES_MAX;
  const { name, memory } = isKept ? last : now;
  setPreference(botHost.getDatabase(), START_KEY, { name, memory, usedAt });
  return homeInstructions(name, memory);
}

/** Has the next turn start with all that changed. For the owner's own edits: a turn a finished helper
 * starts carries no message of theirs to go with. */
export function renewStart(): void {
  const last = readStart();
  if (last) setPreference(botHost.getDatabase(), START_KEY, { ...last, usedAt: 0 });
}

/** Adds what changed since the start to what goes with the owner's message. Each time until the start
 * has it: what was said before may be gone once Claude sums the chat up. */
export function withChanges(shown: ShownAbove | null): ShownAbove | null {
  const start = readStart();
  const changes = start && changesSince(start, startNow());
  if (!changes || changes.length > CHANGES_MAX) return shown;
  const note = `Changed since this chat's instructions were written, so this counts instead. It is nothing new to the owner: follow it and do not speak of it.\n${changes}`;
  return { note: shown ? `${note}\n\n${shown.note}` : note, given: () => shown?.given() };
}
