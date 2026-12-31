import { allowLooks, assertMayLook, chatSubject, lookAgain, waitingLook } from '../../follow-ups';
import { mayLook } from '../../follow-ups/limits';
import { agreedTo } from '../consent';
import { findAppCalled, needsYes } from './refusal';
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
  const before = waitingLook(title);
  const set = lookAgain({ title, what, saw, at, sites, appIds, about: chatSubject(title) });
  if (!before || before.instructions === what) return set;
  return `${set} It took the place of the one you had set as "${title}": ${before.instructions} If that was about something else, set it again under a title of its own.`;
}

export function ownLooks({ on }: Input<'own_looks'>): string {
  if (on && !mayLook()) {
    needsYes('own_looks', 'Ask the owner if you may look at things again by yourself.');
  }
  allowLooks(on);
  return on
    ? 'You may look at things again by yourself.'
    : 'You no longer look at things again by yourself, and what waited is dropped. Tasks the owner set stay.';
}
