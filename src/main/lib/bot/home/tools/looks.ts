import { allowLooks, lookAgain } from '../../follow-ups';
import { mayLook } from '../../follow-ups/limits';
import { findAppCalled, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';
import { notNamed, sitesFor } from './tasks';

/** The bot looks at something again by itself. It only reads, so it takes no yes where the owner wrote
 * of the site or the app; anywhere else it could read what they never spoke of. */
export function lookLater(input: Input<'look_later'>): string {
  const { title, what, saw, at } = input;
  const sites = sitesFor({ sites: input.sites, instructions: what });
  const appIds = input.apps.map((app) => findAppCalled(app).id);
  const strange = notNamed(sites, appIds);
  if (strange.length > 0) {
    throw new ToolRefusal(
      `The owner has not named ${strange.join(', ')}. Look on any public site instead, or ask them if you may.`,
    );
  }
  return lookAgain({ title, what, saw, at, sites, appIds, about: `chat:${title}` });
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
