import log from 'electron-log';
import { wrapPageText } from '../../../browser/safety/untrusted-content';
import { findApp, type InstalledApp, installedApps } from '../../../apps/installed';
import { isInSight, usedUp, waitingWith } from '../answers';
import { botHost } from '../../host';
import { readReply, readWhich, type Reply } from '../../reader';
import { hasUnreadWords, readTypedAt } from '../../sends/moments';
import { isWithoutWords, newestFromOwner, repliesTo, shownAt, wasShown, wordsOf } from '../consent';
import {
  agreed,
  type Card,
  cardFor,
  isDone,
  putUp,
  takeAllowed,
  takeDown,
  wordsOnCard,
} from '../own';
import { readHome } from '../store';

/** Said to the bot as it is, so that it can put it right or ask the owner. */
export class ToolRefusal extends Error {}

export const PRESS = 'Ask them for a plain answer, or to press the button on the card.';
const NOT_READ =
  'Frink could not read the reply of the owner just now, so nothing was done. Call this again once. If it fails again, tell them so.';
const UNREAD =
  'The owner wrote something else meanwhile, which you have not read yet, so nothing was done. End your reply now: their words come to you next. If none came, they took them back.';
const WHICH_ONE =
  'The owner agreed, but more than one thing waits for them and it is not clear to which, so nothing was done. Ask them in one short question which they mean, and name each.';
export const DEALT_WITH = 'This is dealt with already. Call tasks to see what still waits.';
const TOO_EARLY = `The owner typed that yes before this was asked, so it is to something else. ${PRESS}`;

/** A "yes" can stand on a card too; more letters than this were copied from it, maybe to ask. */
const COPIED_MIN = 12;

function isCopyOf(text: string, action: string): boolean {
  const words = wordsOf(text).join(' ');
  return words.length > COPIED_MIN && wordsOf(action).join(' ').includes(words);
}

const withoutTitle = (action: string): string => action.split('\n').slice(1).join('\n');

/** One reading is for all that waits, so that "yes, the first one" is the same answer for each. */
let lastRead: { of: string; which: ReturnType<typeof readWhich> } | undefined;

async function readSay(
  action: string,
  actions: string[],
  { bot, owner }: ReturnType<typeof repliesTo>,
): Promise<Reply | null> {
  if (actions.length === 1) return readReply({ action, bot, owner });
  const of = JSON.stringify([newestFromOwner(), actions, bot, owner]);
  if (lastRead?.of !== of) lastRead = { of, which: readWhich(actions, { bot, owner }) };
  const which = await lastRead.which;
  if (which === null) lastRead = undefined;
  if (which === 'unclear') throw new ToolRefusal(WHICH_ONE);
  return which && (which.includes(actions.indexOf(action)) ? 'yes' : 'other');
}

const homeChat = (): string => readHome(botHost.getDatabase())?.subChatId ?? '';

/** For after the owner's words up to `newest` were read: what they wrote meanwhile can take them back. */
export function assertNewest(newest: string | undefined): void {
  if (newestFromOwner() !== newest || hasUnreadWords(homeChat())) throw new ToolRefusal(UNREAD);
}

/** What the owner's words say to this action since it was put to them: a reader of its own decides, as
 * the bot has read pages. It is asked only when they wrote something since. */
export async function sayTo(key: string, action: string): Promise<Reply> {
  const { bot: lastWords, owner: wrote } = repliesTo(key);
  if (wrote.length === 0) return 'other';
  const actions = waitingWith(action);
  // With more than one, its title alone says which they mean.
  const copied = actions.length === 1 ? actions : actions.map(withoutTitle);
  const owner = wrote.filter((text) => !copied.some((each) => isCopyOf(text, each)));
  if (owner.length === 0) return 'other';
  // A yes to the only thing that waits, which an app put there, is not to what the bot said before it.
  const bot = actions.length === 1 && isWithoutWords(key) ? null : lastWords;
  const [at, newest] = [shownAt(key), newestFromOwner()];
  const say = await readSay(action, actions, { bot, owner });
  // With the presses on a card, these show how often words were misread.
  log.info(`[bot] the owner's reply was read as ${say ?? 'nothing'}`);
  // A button was quicker, whatever the words say.
  if (!wasShown(key)) throw new ToolRefusal(DEALT_WITH);
  if (say === null) throw new ToolRefusal(NOT_READ);
  if (say !== 'yes') return say;
  assertNewest(newest);
  if (shownAt(key) !== at) throw new ToolRefusal(UNREAD);
  const typed = readTypedAt(homeChat());
  if (typed > 0 && typed < at) throw new ToolRefusal(TOO_EARLY);
  return say;
}

type Ask = Card & {
  /** What to ask the owner, as the bot is told it. */
  ask: string;
  /** Called when it is put to them, also once more. */
  onAsk?: () => void;
};

/** About what the card shows at once on a computer. More has to be scrolled to, as the buttons under it
 * are, and a typed yes could be to words the owner never saw. */
const LINES_SEEN = 12;
const LINE_CHARS = 70;

const linesOf = (words: string): number =>
  words
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / LINE_CHARS)), 0);

const SAID_NO = 'The owner said no to this, so it is not done. Do not ask them again.';
const DONE = 'The owner pressed Yes on the card, so this is done already.';

/** What the owner wrote says to one of the bot's own cards, by what stands on it. */
export const sayToCard = async (key: string, card: Card): Promise<Reply> =>
  card.isButtonOnly || !isInSight(key) ? 'other' : sayTo(key, wordsOnCard(card));

/** For right before acting on that, with nothing to wait for in between. While the words were read, a
 * button was pressed, another call used the same yes, or other words came to stand there. */
export function mustStillStand(key: string, card: Card): void {
  const now = cardFor(key);
  if (!now || wordsOnCard(now) !== wordsOnCard(card)) throw new ToolRefusal(DEALT_WITH);
}

/** Holds a change back until the owner said yes to it, on a card or in words, and says to the bot what
 * to ask them. */
export async function needsYes(key: string, { ask, onAsk, ...shown }: Ask): Promise<void> {
  const isLong = linesOf(shown.words) > LINES_SEEN;
  const card = { ...shown, isButtonOnly: shown.isButtonOnly || isLong };
  if (takeAllowed(key)) return;
  if (isDone(key)) throw new ToolRefusal(DONE);
  const waits = cardFor(key);
  const say = waits ? await sayToCard(key, waits) : 'other';
  if (waits) mustStillStand(key, waits);
  if (waits && say === 'yes') {
    agreed(key, waits);
    return usedUp();
  }
  if (say === 'no') {
    takeDown(key);
    throw new ToolRefusal(SAID_NO);
  }
  // It has to stand where they look now.
  if (!isInSight(key)) takeDown(key);
  const id = putUp(key, card);
  onAsk?.();
  const how = card.isButtonOnly
    ? 'Only the button is a yes to this: tell them to press it.'
    : `Once they agree in words, call answer with the id ${id} and yes.`;
  throw new ToolRefusal(
    `${ask} Frink shows them a card with a Yes button that says exactly what would happen, so ask in one short sentence. ${how}`,
  );
}

/** The same for one of the owner's instructions. */
export const needsYesToLine = (
  doing: 'remember' | 'forget',
  line: string,
  ask: string,
): Promise<void> =>
  // Given again, it may have a full stop less.
  needsYes(`${doing}:${wordsOf(line).join(' ') || line}`, {
    title: doing === 'remember' ? 'Remember this' : 'Forget this',
    words: line,
    done: doing === 'remember' ? `I’ll remember: ${line}` : `Forgotten: ${line}`,
    ask: `${ask} The line: "${line}".`,
  });

/** What apps and jobs say. They pass on what strangers wrote, so it is marked as data. */
export const asData = (text: string): string =>
  wrapPageText({ text, origin: 'apps', kind: 'app-data' }).text;

export function findAppCalled(name: string): InstalledApp {
  const apps = installedApps();
  const wanted = name.toLowerCase();
  const app = apps.find((each) => [each.id, each.name.toLowerCase()].includes(wanted));
  if (app) return app;
  const names = apps.map((each) => each.name).join(', ') || 'none';
  throw new ToolRefusal(`There is no app called ${name}. The owner's apps: ${names}.`);
}

export const appName = (id: string): string => findApp(id)?.name ?? id;
