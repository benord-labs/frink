import { setAppBotMode } from '../../../apps';
import { findApp, type InstalledApp } from '../../../apps/installed';
import { botHost } from '../../host';
import { type BotJobRow, getJob } from '../../store';
import { answerFor, askKey, rulesFor } from '../answers';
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
  const own = replyFor(job, reply);
  if (job.state === 'waiting' && own.toLowerCase() === 'always') {
    assertAlways(findApp(job.sourceId));
  }
  const problem = await answerFor(job, own);
  if (problem) throw new ToolRefusal(problem);
  spend(askKey(job));
  return 'Passed on.';
}

/** Always is only for the sites and reason the owner was shown. */
function assertAlways(app: InstalledApp | undefined): void {
  const bot = app?.local?.bot;
  if (!app || !bot || bot.mode === 'auto') return;
  const { shown, key } = rulesFor(app.id, bot);
  if (saidTo(key) === 'always') return void spend(key);
  noteShown(key);
  throw new ToolRefusal(
    `The owner has not said always to this. Tell them what it means: ${app.name} could start work by itself on ${shown.sites.join(', ')}. The reason it gives:\n${asData(shown.why)}\nCall this again once they reply with the word always.`,
  );
}

type May = keyof typeof MODES;

async function setWork(app: InstalledApp, may: May): Promise<string> {
  const { id, name } = app;
  const bot = app.local?.bot;
  if (!bot || bot.sites.length === 0)
    return `${name} does not ask you for work, so there is nothing to change.`;
  if (may === 'always') assertAlways(app);
  const isNamed = namesApp(saidLately(2).join('\n'), name);
  if (may === 'ask' && bot.mode === 'off' && !isNamed) {
    needsYes(`ask:${id}`, `The owner turned ${name} off. Ask them if it may give you work again.`);
  }
  await setAppBotMode(id, MODES[may], rulesFor(id, bot).shown);
  return `Done: ${name} is set to ${may}.`;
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
