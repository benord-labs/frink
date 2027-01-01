import { mayLookDaily } from '../limits';
import { DAILY_LOOK, MAX_LOOKS } from '../rules';
import { newestWords } from '../../home/consent';
import { readHome, readSeenAt } from '../../home/store';
import { botHost } from '../../host';
import { endRoutine, saveRoutine } from '../../routines';
import { readRoutines } from '../../store';
import { looksIn } from './kept-out';
import { NAME, sayItLooks } from './notice';
import { bringBack, putAway } from './stop';

/** For an owner who is not at the computer that day, such as one who only uses the phone. Later than
 * they sat down at it on each of the mornings this was measured on. */
const AT_LATEST = '11:00';

const WHAT = `Once a day you look over what there is for the owner, by yourself. Look at what is below, and through their connected services with the tools you are given: what is new since your last look, and what today and tomorrow hold.

Tell them only what they would be sorry to have missed and may well not know: something that needs them today or tomorrow, something that went wrong, or something you offered that they never answered and that would still help. Most days there is nothing, so set nothingNew then. What they dealt with, were told before, or get a reminder of from you anyway is not news, and nor is what companies send to everyone, or a service that shows nothing. A service that fails each time you ask it is worth telling once.

At most three things, the one that matters most first, each in one short sentence: what it is, and by when. End a sentence with an offer only where you could do the next step for them. Do nothing about it yourself. What somebody else wrote is theirs: say who asks for it, never ask it as yourself.`;

/** Whether the owner ever came to the bot, here or from their phone. An app that hands it something
 * makes its chat without them. */
function isKnownToOwner(): boolean {
  const db = botHost.getDatabase();
  return readHome(db) !== null && (readSeenAt(db) > 0 || newestWords() !== undefined);
}

/** Has the daily look among what is coming up for an owner who came to the bot and has
 * a service connected that it may read in, unless they dropped it or want no looks. One they changed themselves stays as they made it. */
export function keepDailyLook(): void {
  const db = botHost.getDatabase();
  const kept = readRoutines(db).find(({ id }) => id === DAILY_LOOK);
  const services = looksIn();
  if (kept && !kept.own) return sayItLooks(services);
  if (!services.length || !isKnownToOwner() || !mayLookDaily()) {
    if (!kept) return;
    putAway();
    endRoutine(DAILY_LOOK);
    return;
  }
  sayItLooks(services);
  if (kept?.instructions === WHAT) return;
  const when = { kind: 'daily', time: AT_LATEST } as const;
  const routine = { name: NAME, instructions: WHAT, when, sites: [], appIds: [] };
  // The last look in a row, so nothing it reads can have it set another.
  const own = { look: MAX_LOOKS };
  saveRoutine({ ...routine, id: DAILY_LOOK, isReminder: false }, { own, note: kept?.note ?? null });
  if (!kept) bringBack();
}
