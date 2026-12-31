import { clip } from '../../brief/asks';
import { botHost } from '../host';
import { saveRoutine } from '../routines';
import type { Reminder } from '../scope';
import { type BotJobRow, readRoutines } from '../store';
import { laterAt, localTime } from '../when';
import { DAYTIME, isNight, MAX_OPEN } from './limits';

// What the bot sets for itself is a one-off like the owner's own. Pages it read may have put it up to
// it, so how much, when and what it may do is limited here, not in its instructions.

const TITLE_MAX = 120;

/** A job sets a reminder for the owner. A second one takes the place of its first, also from a later
 * run of the same task, which may see the same thing each time. */
export function remindFromJob(job: BotJobRow, { words, at }: Reminder): string {
  const by = job.sourceKind === 'routine' ? job.sourceId : job.id;
  const due = laterAt(at, botHost.now());
  if (isNight(due)) throw new Error(`Pick a time between ${DAYTIME}, when the owner is awake.`);
  const own = readRoutines(botHost.getDatabase()).filter((routine) => routine.own);
  const earlier = own.find((routine) => routine.own?.by === by);
  if (!earlier && own.length >= MAX_OPEN) {
    throw new Error('Too many of your reminders wait already. Say it in bot_finish instead.');
  }
  saveRoutine(
    {
      id: earlier?.id,
      name: clip(words, TITLE_MAX),
      instructions: words,
      when: { kind: 'once', at: due },
      sites: [],
      appIds: [],
      isReminder: true,
    },
    { by },
  );
  return `Set. The owner is told on ${localTime(due)}. Go on with the job.`;
}
