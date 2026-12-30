import { setAppBotMode } from '../../../apps';
import { findApp, type InstalledApp } from '../../../apps/installed';
import { botHost } from '../../host';
import { type BotJobRow, getJob } from '../../store';
import { answerFor, askKey, pendingJobs, rulesFor } from '../answers';
import { namesApp } from '../avoid';
import { answerWith, noteShown, saidLately, saidSince, saidTo, spend } from '../consent';
import { setNews } from './news';
import { asData, findAppCalled, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

const MODES = { always: 'auto', ask: 'ask', never: 'off' } as const;
const PRESS = 'Ask them for a plain answer, or to press the button on the card.';

/** What to pass on of the owner's reply; a no only ever drops the job, so it needs none. */
function replyFor(job: BotJobRow, reply: string): string {
  const key = askKey(job);
  const say = reply.toLowerCase();
  if (say === 'no' && (job.state === 'waiting' || job.ask !== 'question')) return say;
  if (saidSince(key).length === 0) {
    throw new ToolRefusal(`The owner has not replied since this was asked. ${PRESS}`);
  }
  if (job.state === 'needs_you' && job.ask === 'question') {
    // Whole, so that nothing they said with it is left out.
    const own = answerWith(key, reply);
    if (own !== undefined) return own;
    const said = saidSince(key).join('\n');
    throw new ToolRefusal(
      `Pass on the owner's own words. Since this was asked they wrote:\n${said}`,
    );
  }
  const said = saidTo(key);
  if (said === 'no' || (job.state === 'waiting' && said === null)) {
    throw new ToolRefusal(`The owner has not said yes to this. ${PRESS}`);
  }
  return reply;
}

export async function answer({ id, reply }: Input<'answer'>): Promise<string> {
  const job = getJob(botHost.getDatabase(), id);
  if (!job || (job.state !== 'waiting' && job.state !== 'needs_you')) {
    throw new ToolRefusal('That is not waiting anymore. Call tasks to see what is.');
  }
  if (pendingJobs()[0]?.id !== id) {
    throw new ToolRefusal('Answer the current ask above the message box first. This one is next.');
  }
  const own = replyFor(job, reply);
  if (job.state === 'waiting' && own.toLowerCase() === 'always') {
    assertAlways(findApp(job.sourceId));
  }
  const problem = await answerFor(job, own);
  if (problem) throw new ToolRefusal(problem);
  spend(askKey(job));
  return 'Passed on.';
}

type AppBot = NonNullable<NonNullable<InstalledApp['local']>['bot']>;

/** What an app the owner turned off would do again without a yes each time. */
const readsAgain = ({ mode, reads }: AppBot): string[] =>
  mode === 'off' && reads ? [`read pages on ${reads.join(', ')} by itself, signed in as them`] : [];

/** Always is only for the sites and reason the owner was shown. */
function assertAlways(app: InstalledApp | undefined): void {
  const bot = app?.local?.bot;
  if (!app || !bot || bot.mode === 'auto') return;
  const { shown, key: rule } = rulesFor(app.id, bot);
  const again = readsAgain(bot);
  // An always from before the app was turned off, or for other pages, was no yes to reading these.
  const key = [rule, ...again].join(':');
  if (saidTo(key) === 'always') return void spend(key);
  noteShown(key);
  const could = [`start work by itself on ${shown.sites.join(', ')}`, ...again];
  throw new ToolRefusal(
    `The owner has not said always to this. Tell them what it means: ${app.name} could ${could.join(', and ')}. The reason it gives:\n${asData(shown.why)}\nCall this again once they reply with the word always.`,
  );
}

type May = keyof typeof MODES;

/** What a rule means for the pages an app reads by itself, which needs no yes each time. */
const readsThen = (reads: string[], may: May): string =>
  `It ${may === 'never' ? 'can no longer' : 'can'} read pages on ${reads.join(', ')} by itself.`;

/** An app the owner turned off does nothing again until they said yes to that. Naming it is enough
 * for one that asks before each job, but not for one that would read pages at once. */
function assertOnAgain({ id, name }: InstalledApp, bot: AppBot): void {
  if (bot.mode !== 'off') return;
  if (!bot.reads && namesApp(saidLately(2).join('\n'), name)) return;
  const work = bot.sites.length > 0 ? ['give you work'] : [];
  const what = [...work, ...readsAgain(bot)].join(', and ');
  needsYes(`ask:${id}:${what}`, `The owner turned ${name} off. Ask them if it may again ${what}.`);
}

async function setWork(app: InstalledApp, asked: May): Promise<string> {
  const { id, name } = app;
  const bot = app.local?.bot;
  const givesWork = !!bot && bot.sites.length > 0;
  if (!bot || (!givesWork && !bot.reads))
    return `${name} does not ask you for work, so there is nothing to change.`;
  const may = asked === 'always' && !givesWork ? 'ask' : asked;
  if (may === 'always') assertAlways(app);
  if (may === 'ask') assertOnAgain(app, bot);
  await setAppBotMode(id, MODES[may], rulesFor(id, bot).shown);
  const done = `Done: ${name} is set to ${may}.`;
  return bot.reads ? `${done} ${readsThen(bot.reads, may)}` : done;
}

function toldBy(end: PromiseSettledResult<string | undefined>): string | undefined {
  if (end.status === 'fulfilled') return end.value;
  return end.reason instanceof Error ? end.reason.message : String(end.reason);
}

export async function setApp(input: Input<'set_app'>): Promise<string> {
  const { app: called, may, news, event } = input;
  if (!may && !news) throw new ToolRefusal('Say what changes: may or news.');
  const app = findAppCalled(called);
  // One that is refused does not hold up the other, and both are told.
  const ends = await Promise.allSettled([
    may && setWork(app, may),
    news && setNews(app, news, event),
  ]);
  const said = ends.map(toldBy).filter(Boolean).join(' ');
  if (ends.some(({ status }) => status === 'rejected')) throw new ToolRefusal(said);
  return said;
}
