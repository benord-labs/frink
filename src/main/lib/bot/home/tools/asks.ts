import { setAppBotMode } from '../../../apps';
import type { InstalledApp } from '../../../apps/installed';
import { botHost } from '../../host';
import type { Answer } from '../../runner';
import { openCards, turnDown } from '../../sends';
import { type BotJobRow, getJob } from '../../store';
import {
  answerFor,
  askKey,
  isPlainNo,
  pendingJobs,
  rulesFor,
  usedUp,
  wordsOfAsk,
} from '../answers';
import { answerWith, saidSince, spend } from '../consent';
import { cardOf, doOwn, isOwnAsk, takeDown } from '../own';
import { setNews } from './news';
import {
  asData,
  DEALT_WITH,
  findAppCalled,
  mustStillStand,
  needsYes,
  PRESS,
  sayTo,
  sayToCard,
  ToolRefusal,
} from './refusal';
import type { Input } from './schemas';

const NO_REPLY = `The owner has not replied since this was asked. ${PRESS}`;
const MODES = { always: 'auto', ask: 'ask', never: 'off' } as const;
/** What to pass on of the owner's reply; a no only ever drops the job, so it needs none. */
async function replyFor(job: BotJobRow, reply: string): Promise<Answer> {
  const key = askKey(job);
  if (isPlainNo(reply) && (job.state === 'waiting' || job.ask !== 'question'))
    return { text: 'no', isYes: false };
  const said = saidSince(key);
  if (said.length === 0) throw new ToolRefusal(NO_REPLY);
  if (job.state === 'waiting') {
    if ((await sayTo(key, wordsOfAsk(job))) === 'yes') return { text: 'yes', isYes: true };
    throw new ToolRefusal(`The owner has not said yes to this. ${PRESS}`);
  }
  if (job.ask !== 'question') return { text: reply, isYes: false };
  // Whole, so that nothing they said with it is left out.
  const own = answerWith(key, reply);
  if (own === undefined) {
    throw new ToolRefusal(
      `Pass on the owner's own words. Since this was asked they wrote:\n${said.join('\n')}`,
    );
  }
  if (job.preview === null) return { text: own, isYes: false };
  const isYes = (await sayTo(key, wordsOfAsk(job))) === 'yes';
  // With all they wrote after it, also while it was read: that may take it back.
  const byNow = saidSince(key);
  const from = byNow.lastIndexOf(own);
  // It was put to them again, as a yes to something else was used.
  if (from < 0) throw new ToolRefusal(NO_REPLY);
  return { text: byNow.slice(from).join('\n'), isYes };
}

/** A message on a card. Only ever a no: the button stays the one yes. */
function answerCard(id: string, reply: string): string {
  if (isPlainNo(reply) && turnDown(id))
    return 'The card is closed and nothing was sent. Ask for a new one only if they want other words sent.';
  throw new ToolRefusal(
    'Only the button on the card is a yes to a message. Ask them to press it, or reply no here if it should not go.',
  );
}

export async function answer({ id, reply }: Input<'answer'>): Promise<string> {
  const isCard = openCards().some((card) => card.id === id);
  return isCard ? answerCard(id, reply) : answerAsked(id, reply);
}

/** One of the bot's own cards. A yes does what stands on it, by what the owner wrote. */
async function answerOwn(job: BotJobRow, reply: string): Promise<string> {
  const key = askKey(job);
  const card = cardOf(job);
  if (!card) throw new ToolRefusal(DEALT_WITH);
  const say = isPlainNo(reply) ? 'no' : await sayToCard(key, card);
  mustStillStand(key, card);
  if (say === 'yes') {
    usedUp();
    return doOwn(job);
  }
  if (say === 'no') {
    takeDown(key);
    return 'The card is closed and nothing was done.';
  }
  throw new ToolRefusal(
    `The owner has not said a plain yes to what the card says. If they want it another way, call the same tool again with the change, which puts up a new card. Else: ${PRESS}`,
  );
}

async function answerAsked(id: string, reply: string): Promise<string> {
  const job = getJob(botHost.getDatabase(), id);
  if (!job || (job.state !== 'waiting' && job.state !== 'needs_you')) {
    throw new ToolRefusal('That is not waiting anymore. Call tasks to see what is.');
  }
  if (isOwnAsk(job)) return answerOwn(job, reply);
  if (pendingJobs()[0]?.id !== id) {
    throw new ToolRefusal('Answer the current ask above the message box first. This one is next.');
  }
  await answerFor(job, await replyFor(job, reply));
  spend(askKey(job));
  return 'Passed on.';
}

type AppBot = NonNullable<NonNullable<InstalledApp['local']>['bot']>;

/** What an app the owner turned off would do again without a yes each time. */
const readsAgain = ({ mode, reads }: AppBot): string[] =>
  mode === 'off' && reads ? [`read pages on ${reads.join(', ')} by itself, signed in as them`] : [];

/** Always is only for the sites and reason the owner was shown. */
async function assertAlways(app: InstalledApp, bot: AppBot): Promise<void> {
  if (bot.mode === 'auto') return;
  const { shown, key: rule } = rulesFor(app.id, bot);
  const again = readsAgain(bot);
  // An always from before the app was turned off, or for other pages, was no yes to reading these.
  const key = [rule, ...again].join(':');
  const could = [`start work by itself on ${shown.sites.join(', ')}`, ...again].join(', and ');
  await needsYes(key, {
    title: `From now on ${app.name} needs no yes from you`,
    words: `Without asking you each time, ${app.name} may ${could}.\nWhy, in its words: ${shown.why}`,
    done: `OK. ${app.name} may ${could} from now on.`,
    isButtonOnly: true,
    ask: `The owner has not said always to this. Ask if they want it, and tell them what it means: from now on, without asking, ${app.name} could ${could}. The reason it gives:\n${asData(shown.why)}\n`,
  });
}

type May = keyof typeof MODES;

/** What a rule means for the pages an app reads by itself, which needs no yes each time. */
const readsThen = (reads: string[], may: May): string =>
  `It ${may === 'never' ? 'can no longer' : 'can'} read pages on ${reads.join(', ')} by itself.`;

/** An app the owner turned off does nothing again until they said yes to that. Naming it is none: that
 * could be in "keep it off". */
async function assertOnAgain({ id, name }: InstalledApp, bot: AppBot): Promise<void> {
  if (bot.mode !== 'off') return;
  const work = bot.sites.length > 0 ? ['give you work'] : [];
  const what = [...work, ...readsAgain(bot)].join(', and ');
  await needsYes(`ask:${id}:${what}`, {
    title: `Turn ${name} on again`,
    words: `You turned ${name} off. On again, it may ${what}.`,
    done: `${name} is on again.`,
    // It reads at once, signed in as them.
    isButtonOnly: readsAgain(bot).length > 0,
    ask: `The owner turned ${name} off. Ask them if it may again ${what}.`,
  });
}

async function setWork(app: InstalledApp, asked: May): Promise<string> {
  const { id, name } = app;
  const bot = app.local?.bot;
  const givesWork = !!bot && bot.sites.length > 0;
  if (!bot || (!givesWork && !bot.reads))
    return `${name} does not ask you for work, so there is nothing to change.`;
  const may = asked === 'always' && !givesWork ? 'ask' : asked;
  if (may === 'always') await assertAlways(app, bot);
  if (may === 'ask') await assertOnAgain(app, bot);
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
