import { allowLooks, assertMayLook, chatSubject, lookAgain } from '../../follow-ups';
import { keepDailyLook } from '../../follow-ups/daily';
import { mayLookKey } from '../../follow-ups/daily/gate';
import { keepOut, letIn, looksIn } from '../../follow-ups/daily/kept-out';
import { needsNoNotice } from '../../follow-ups/daily/notice';
import { stopDailyLook } from '../../follow-ups/daily/stop';
import { mayLook, mayLookDaily, takeBack } from '../../follow-ups/limits';
import { DAILY_LOOK, LOOK } from '../../follow-ups/rules';
import { comingUp } from '../../routines';
import { agreedJustNow, agreedTo, newestWords, spend } from '../consent';
import { findAppCalled, needsYes } from './refusal';
import { localTime } from '../../when';
import type { Input } from './schemas';
import { notNamed, sitesFor } from './tasks';

type Words = Pick<Input<'look_later'>, 'title' | 'what' | 'saw'>;

/** Looks put to the owner for a yes, in the words they had then. */
const asked = new Map<string, Words>();

/** The bot looks at something again by itself. It only reads, so it takes no yes where the owner wrote
 * of the site or the app; anywhere else it could read what they never spoke of. */
export function lookLater(input: Input<'look_later'>): string {
  const { at } = input;
  const sites = sitesFor({ sites: input.sites, instructions: input.what });
  const appIds = input.apps.map((app) => findAppCalled(app).id);
  let words: Words = input;
  takeBack(LOOK + chatSubject(words.title), newestWords());
  // Before the owner is asked for a yes, which is for one time.
  assertMayLook({ about: chatSubject(words.title), at });
  const strange = notNamed(sites, appIds);
  if (strange.length > 0) {
    const key = `look:${JSON.stringify([sites, appIds])}`;
    if (!agreedTo(key)) asked.set(key, words);
    needsYes(
      key,
      `The owner has not named ${strange.join(', ')}. Look on any public site instead, or ask them if you may look there, and for what:\n${words.what}\n`,
    );
    words = asked.get(key) ?? words;
  }
  const { title, what, saw } = words;
  return lookAgain({ title, what, saw, at, sites, appIds, about: chatSubject(title) });
}

const NOTHING_TO_LOOK_IN =
  'The daily look is on, but it has nothing to look in: it starts once Gmail, ClickUp, Linear, Shortcut or Jira is connected under Settings → Plugins.';

function dailyIsOn(): string {
  const look = comingUp().find(({ id }) => id === DAILY_LOOK);
  if (!look) return NOTHING_TO_LOOK_IN;
  const next =
    look.nextAt === null ? 'once you are woken up' : `${localTime(look.nextAt)} at the latest`;
  return `You look through their connected services once a day again. Next: ${next}.`;
}

const inWords = new Intl.ListFormat('en', { type: 'conjunction' });

/** What turns a look on takes a yes the owner wrote just now, to just that question: no words the bot
 * quotes of them count, as what it read may have it quote any. */
function needsNewYes(key: string, ask: string): void {
  if (!agreedJustNow(key)) spend(key);
  needsYes(key, ask);
}

/** Keeps the daily look out of one service, or lets it in again. */
function lookInService(name: string, on: boolean): string {
  const reads = mayLookDaily() && looksIn().includes(name);
  if (on && !reads) {
    needsNewYes(mayLookKey(name), `Ask the owner if you may look in ${name} once a day.`);
    letIn(name);
    needsNoNotice(name);
  }
  if (!on) {
    keepOut(name);
    // One that runs now may have read there already.
    stopDailyLook();
  }
  if (on && !mayLookDaily()) allowLooks(true, 'daily');
  else keepDailyLook();
  if (!mayLookDaily()) return `The daily look is off, and would stay out of ${name}.`;
  const places = looksIn();
  if (places.length === 0) return 'The daily look has no service left to read in.';
  return `The daily look reads in ${inWords.format(places)}, and nowhere else.`;
}

export function ownLooks({ which, on, service }: Input<'own_looks'>): string {
  if (service) return lookInService(service, on);
  const isOff = !mayLookDaily() || (which === 'all' && !mayLook());
  if (on && isOff) {
    const what =
      which === 'daily' ? 'look over their connected services once a day' : 'look at things';
    needsNewYes(`own_looks:${which}`, `Ask the owner if you may ${what} by yourself.`);
  }
  allowLooks(on, which);
  if (on) {
    const daily = dailyIsOn();
    return which === 'daily' ? daily : `You may look at things again by yourself. ${daily}`;
  }
  return mayLook()
    ? 'The daily look is off. You still look again at single things you follow through.'
    : 'You no longer look at things by yourself, and what waited is dropped. Tasks the owner set stay.';
}
