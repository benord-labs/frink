import type { BotAskKind } from '../../../../shared/types/bot';
import { readBotHome } from '../../bot';
import { readAskedAt, readHome, readProfile, readSeenAt } from '../../bot/home/store';
import { botHost } from '../../bot/host';
import { isTold } from '../../bot/runner';
import { type BotJobRow, isBeside, readPaused, shownJobs } from '../../bot/store';
import { seenOnPhoneAt } from '../domain/bot';
import type { WaitingKind } from '../live-activity/counts';
import type { Alert } from '../notifications';

/** Fixed words, as alerts pass through Expo and Apple in the clear: what was asked, found or
 * remembered stays on the computer. Only the name is the owner's own. */
const ASKS: Record<BotAskKind | 'permission', string> = {
  permission: 'Can I get a quick yes?',
  question: 'I have a question for you.',
  sign_in: 'I need you at the computer for a moment.',
  human_check: 'I need you at the computer for a moment.',
  warning: 'I need you at the computer for a moment.',
};
const CHAT_ASKS: Record<WaitingKind, string> = {
  question: ASKS.question,
  permission: 'I need your OK for something.',
  plan: 'I need you for a moment.',
  attention: 'I need you for a moment.',
};

type News = {
  id: string;
  key: string;
  at: number;
  body: string;
  kind: 'asks' | 'waits' | 'reminder' | 'result';
  /** An app told this: the bot did nothing for it. */
  fromApp: boolean;
};

function newsWords(job: BotJobRow): Pick<News, 'kind' | 'body'> {
  const { state, sourceKind, startedAt, ask } = job;
  if (state === 'waiting') return { kind: 'asks', body: ASKS.permission };
  if (state === 'needs_you') return { kind: 'asks', body: ASKS[ask ?? 'question'] };
  if (state === 'failed') return { kind: 'result', body: 'Something didn’t work out.' };
  if (isBeside(job)) return { kind: 'waits', body: 'Someone is waiting for you.' };
  // A reminder is told as it is, so nothing ever ran for it.
  const isReminder = sourceKind === 'routine' && startedAt === null;
  return isReminder
    ? { kind: 'reminder', body: 'Here’s your reminder.' }
    : { kind: 'result', body: 'I have something for you.' };
}

function newsOf(job: BotJobRow): News {
  const { id, state, sourceKind, createdAt, startedAt, endedAt } = job;
  const at = endedAt ?? startedAt ?? createdAt;
  const fromApp = sourceKind === 'app' && state === 'done';
  return { id, key: `${id}:${state}:${at}`, at, fromApp, ...newsWords(job) };
}

/** What the owner was shown is no news: on a phone, or on the computer with Frink in view after it came
 * and input since, as with any chat. One that asks still waits for them after they leave. */
function wasSeen({ at, kind }: News, inViewAt: number, idle: number): boolean {
  const db = botHost.getDatabase();
  // A job started long before it had to ask.
  if (kind === 'asks') return seenOnPhoneAt() >= readAskedAt(db);
  // Idle is whole seconds: never taken for input that came after, at most a look later.
  const lastInput = botHost.now() - (idle + 1) * 1000;
  return seenOnPhoneAt() >= at || (Math.max(inViewAt, readSeenAt(db)) >= at && lastInput > at);
}

/** Several at once are one alert, about the newest. */
function together(news: News[], several: string): News[] {
  if (news.length < 2) return news;
  const newest = news.reduce((a, b) => (b.at > a.at ? b : a));
  // As urgent as the most urgent of them.
  const { kind } = news.find((each) => each.kind !== 'result') ?? newest;
  return [{ ...newest, kind, body: several }];
}

async function toAlert({ id, body, kind }: News): Promise<Alert> {
  const db = botHost.getDatabase();
  // An app can ask before the bot was ever opened, and the alert has to open something.
  const { chatId, subChatId } = readHome(db) ?? (await readBotHome());
  const asks = kind === 'asks';
  return {
    title: readProfile(db).name,
    body,
    urgent: kind !== 'result',
    collapseId: asks ? chatId : `${chatId}:news`,
    // The two kinds every phone knows, so an older one opens the chat as well.
    data: { type: asks ? 'needs-you' : 'session-completed', chatId, subChatId, botItem: id },
  };
}

/** Whether Frink is in view, whether nobody is at it, and whole seconds since the last input. */
type Desk = { inView: boolean; away: boolean; idle: number };

/** Watches the bot's background work for the phone. What is there at the first look is not news, and
 * something new must hold for two looks, so one dealt with at the computer never gets here. */
export function watchBotNews() {
  let told: Set<string> | null = null;
  let last = new Set<string>();
  // The last look that found Frink in view: focus may move on before the next one.
  let inViewAt = 0;
  return {
    forget: (): void => {
      told = null;
    },
    /** What to tell now, each thing once: one alert for all that asks, and one for all that does not. */
    look: async ({ inView, away, idle }: Desk): Promise<Alert[]> => {
      if (inView) inViewAt = botHost.now();
      const db = botHost.getDatabase();
      const all = shownJobs(db).filter(isTold).map(newsOf);
      const keys = new Set(all.map(({ key }) => key));
      const known = told ?? keys;
      // Asleep, what an app tells waits in the chat, as at the computer.
      const asleep = readPaused(db);
      const old = all.filter(({ key, fromApp }) => known.has(key) || (fromApp && asleep));
      told = new Set(old.map(({ key }) => key));
      const fresh = all.filter((news) => !old.includes(news));
      const due = away ? fresh.filter(({ key }) => last.has(key)) : [];
      last = new Set(fresh.map(({ key }) => key));
      for (const { key } of due) told.add(key);
      const unseen = due.filter((news) => !wasSeen(news, inViewAt, idle));
      const asks = unseen.filter(({ kind }) => kind === 'asks');
      const rest = unseen.filter(({ kind }) => kind !== 'asks');
      const alerts = [
        ...together(asks, 'I need you for a few things.'),
        ...together(rest, 'I have a few things for you.'),
      ];
      return Promise.all(alerts.map(toAlert));
    },
  };
}

/** An alert about the bot's own chat, in its name; any other chat's is left as it is. */
export function inBotName(alert: Alert, chatId: string, waits?: WaitingKind): Alert {
  const db = botHost.getDatabase();
  if (readHome(db)?.chatId !== chatId) return alert;
  const own = { ...alert, title: readProfile(db).name };
  if (waits) return { ...own, body: CHAT_ASKS[waits] };
  // Apart from what waits for a yes, which a reply must not push away.
  return { ...own, body: 'I wrote back.', collapseId: `${chatId}:reply` };
}
