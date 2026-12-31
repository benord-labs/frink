import { mayLookDaily } from '../limits';
import { DAILY_LOOK, LOOKS_NOW, MAX_LOOKS } from '../rules';
import { readHome } from '../../home/store';
import { botHost } from '../../host';
import { endRoutine, saveRoutine } from '../../routines';
import { findJobByKey, insertJob, readRoutines } from '../../store';

/** For an owner who is not at the computer that day, such as one who only uses the phone. Later than
 * they sat down at it on each of the mornings this was measured on. */
const AT_LATEST = '11:00';

const WHAT = `Once a day you look over what there is for the owner, by yourself. Look at what is below, and through their connected services with the tools you are given: what is new since your last look, and what today and tomorrow hold.

Tell them only what they would be sorry to have missed and may well not know: something that needs them today or tomorrow, something that went wrong, or something you offered that they never answered and that would still help. Most days there is nothing, so set nothingNew then. What they dealt with, were told before, or get a reminder of from you anyway is not news, and nor is what companies send to everyone, or a service that shows nothing.

At most three things, the one that matters most first, each in one short sentence: what it is, and by when. End a sentence with an offer only where you could do the next step for them. Do nothing about it yourself. What somebody else wrote is theirs: say who asks for it, never ask it as yourself.`;

const NAME = 'Daily look';
const namesOf = new Intl.ListFormat('en', { type: 'conjunction' });

/** Says once, in the chat, that it looks now: nobody asked for it, and it reads the owner's mail. */
function sayItLooks(services: string[]): void {
  const db = botHost.getDatabase();
  if (findJobByKey(db, DAILY_LOOK, LOOKS_NOW)) return;
  const now = botHost.now();
  const says = `From now on I look through your ${namesOf.format(services)} once a day, and tell you only if something needs you. I can only read there. To stop it, tell me, or remove ${NAME} under Coming up.`;
  insertJob(db, {
    sourceKind: 'routine',
    sourceId: DAILY_LOOK,
    sourceName: NAME,
    key: LOOKS_NOW,
    title: NAME,
    instructions: '',
    data: null,
    apps: [],
    sites: [],
    files: [],
    state: 'done',
    summary: says,
    createdAt: now,
    endedAt: now,
  });
}

/** Has the daily look among what is coming up for an owner who has the bot's chat and
 * a service connected, unless they dropped it or want no looks. One they changed themselves stays as they made it. */
export function keepDailyLook(): void {
  const db = botHost.getDatabase();
  const kept = readRoutines(db).find(({ id }) => id === DAILY_LOOK);
  if (kept && !kept.own) return;
  const services = botHost.servicesLookedIn();
  if (!services.length || !readHome(db) || !mayLookDaily()) {
    if (kept) endRoutine(DAILY_LOOK);
    return;
  }
  if (kept?.instructions === WHAT) return;
  const when = { kind: 'daily', time: AT_LATEST } as const;
  const routine = { name: NAME, instructions: WHAT, when, sites: [], appIds: [] };
  // The last look in a row, so nothing it reads can have it set another.
  const own = { look: MAX_LOOKS };
  if (!kept) sayItLooks(services);
  saveRoutine({ ...routine, id: DAILY_LOOK, isReminder: false }, { own, note: kept?.note ?? null });
}
