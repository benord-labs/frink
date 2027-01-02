import { allowLooks, assertMayLook, chatSubject, lookAgain } from '../../follow-ups';
import { mayLook } from '../../follow-ups/limits';
import { sitesText } from '../../../../../shared/lib/bot/sites-text';
import { localTime } from '../../when';
import { findAppCalled, needsYes } from './refusal';
import type { Input } from './schemas';
import { notNamed, sitesFor } from './tasks';

type Look = Pick<Input<'look_later'>, 'title' | 'what' | 'saw' | 'at'>;

/** Looks put to the owner for a yes, as they were then. */
const asked = new Map<string, Look>();

/** The bot looks at something again by itself. It only reads, so it takes no yes where the owner wrote
 * of the site or the app; anywhere else it could read what they never spoke of. */
export async function lookLater(input: Input<'look_later'>): Promise<string> {
  const sites = await sitesFor({ sites: input.sites, instructions: input.what });
  const appIds = input.apps.map((app) => findAppCalled(app).id);
  let look: Look = input;
  // Before the owner is asked for a yes, which is for one time.
  assertMayLook({ about: chatSubject(input.title), at: input.at });
  const strange = notNamed(sites, appIds);
  if (strange.length > 0) {
    const key = `look:${JSON.stringify([sites, appIds])}`;
    await needsYes(key, {
      title: `Look at this again by myself: ${input.title}`,
      words: `When: ${localTime(new Date(input.at).getTime())}\nWhere: ${sitesText(strange)}, signed in as you. I only read there.\nWhat for: ${input.what}`,
      done: 'OK, I’ll look again.',
      ask: `The owner has not named ${strange.join(', ')}. Look on any public site instead, or ask them if you may look there, and for what:\n${input.what}\n`,
      onAsk: () => asked.set(key, input),
    });
    look = asked.get(key) ?? look;
  }
  const { title, what, saw, at } = look;
  return lookAgain({ title, what, saw, at, sites, appIds, about: chatSubject(title) });
}

export async function ownLooks({ on }: Input<'own_looks'>): Promise<string> {
  if (on && !mayLook()) {
    await needsYes('own_looks', {
      title: 'Look at things again by myself',
      words:
        'Later on, and without asking you each time, such as whether an answer came. I only read.',
      done: 'OK, I’ll look at things again by myself.',
      ask: 'Ask the owner if you may look at things again by yourself.',
    });
  }
  allowLooks(on);
  return on
    ? 'You may look at things again by yourself.'
    : 'You no longer look at things again by yourself, and what waited is dropped. Tasks the owner set stay.';
}
