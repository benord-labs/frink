import { z } from 'zod';
import {
  type LimitWait,
  MAX_AUTO_CARRY_ONS,
  type RestartCut,
  type RetriedPrompt,
} from '../../types/limit-wait';
import { AI_PROVIDERS } from '../ai-providers';

const DAY_MS = 24 * 60 * 60_000;
const SOON_MS = 2 * 60_000;
const MAX_NAMED_WORK = 3;
/** A message's metadata, whose other fields belong to other features and are kept as they are. */
const MessageMetadata = z.looseObject({});

function startOfDay(at: number): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** "at 3:05 PM", "tomorrow at 9:00 AM", "on Saturday at 9:00 AM", "on 24 December at 9:00 AM". */
export function formatCarryOnTime(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY_MS);
  if (days <= 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const date = new Date(at).toLocaleDateString(
    [],
    days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' },
  );
  return `on ${date} at ${time}`;
}

/** What a stopped chat says: what happened, and what Frink does next. */
export type LimitWaitCopy = { line: string; detail: string | null };

function waitingCopy(
  reached: string,
  resumeAt: number,
  keepsAwake: boolean,
  now: number,
  isMac: boolean,
): LimitWaitCopy {
  if (resumeAt <= now) return { line: 'Carrying on now…', detail: null };
  const computer = isMac ? 'Mac' : 'computer';
  const detail = keepsAwake
    ? `Frink keeps your ${computer} awake until then.`
    : `If Frink is closed or your ${computer} is asleep then, it carries on once it's back, unless that is over a day later.`;
  return { line: `${reached} Carries on by itself ${formatCarryOnTime(resumeAt, now)}.`, detail };
}

/** Whether a chat carries on within about a minute, as one cut off by Frink closing does. */
export const carriesOnSoon = (resumeAt: number, now: number): boolean => resumeAt - now <= SOON_MS;

function cutOffLine({ midTurn, asking, background }: RestartCut): string {
  if (asking) return 'Frink closed before you answered this question.';
  if (midTurn || background.length === 0) return 'Frink closed while this was working.';
  return 'Frink closed while this was waiting for background work, which stopped.';
}

function stoppedWork({ background }: RestartCut): string | null {
  if (background.length === 0) return null;
  const named = background.slice(0, MAX_NAMED_WORK).map(({ name }) => name);
  const more = background.length - named.length;
  return `Stopped: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
}

function restartCopy(
  { state, resumeAt }: Pick<LimitWait, 'state' | 'resumeAt'>,
  restart: RestartCut,
  now: number,
): LimitWaitCopy {
  const cutOff = cutOffLine(restart);
  const detail = stoppedWork(restart);
  if (state === 'waiting' && resumeAt !== null) {
    if (resumeAt <= now) return { line: 'Carrying on now…', detail };
    const when = carriesOnSoon(resumeAt, now)
      ? 'in about a minute'
      : formatCarryOnTime(resumeAt, now);
    return { line: `${cutOff} It carries on by itself ${when}.`, detail };
  }
  if (restart.asking) return { line: `${cutOff} Press Continue and it asks again.`, detail };
  if (state !== 'stopped') return { line: cutOff, detail };
  const tried = `Carrying on didn't work after ${MAX_AUTO_CARRY_ONS} tries, so Frink stopped trying.`;
  return { line: `${cutOff} ${tried}`, detail };
}

/** The plain words a stopped chat shows, for the desktop row and anywhere else that shows a wait;
 * none for a chat moved to another login, whose transcript already shows the limit. */
export function limitWaitCopy(
  wait: Pick<LimitWait, 'provider' | 'state' | 'restart' | 'resetsAt' | 'resumeAt' | 'keepsAwake'>,
  now: number,
  isMac: boolean,
): LimitWaitCopy | null {
  if (wait.restart) return restartCopy(wait, wait.restart, now);
  if (wait.state === 'moved') return null;
  const name = AI_PROVIDERS[wait.provider].name;
  const reached = `${name} usage limit reached.`;
  const resetAhead = wait.resetsAt !== null && wait.resetsAt > now ? wait.resetsAt : null;
  if (wait.state === 'waiting' && wait.resumeAt !== null) {
    return waitingCopy(reached, wait.resumeAt, wait.keepsAwake, now, isMac);
  }
  if (wait.state === 'unknown') {
    const line = `${reached} Frink couldn't tell when it resets, so it won't carry on by itself.`;
    return { line, detail: null };
  }
  if (wait.state === 'stopped') {
    const line = `Still at the ${name} usage limit after ${MAX_AUTO_CARRY_ONS} tries, so Frink stopped carrying on by itself.`;
    return { line, detail: null };
  }
  if (resetAhead === null) return { line: `Your ${name} usage limit has reset.`, detail: null };
  return { line: `${reached} It resets ${formatCarryOnTime(resetAhead, now)}.`, detail: null };
}

/** A transcript after a Retry carry-on: the failed reply gone, and the prompt noting when Frink
 * re-sent it by itself (a click clears the note). */
export function retriedTranscript<M extends { id: string; metadata?: unknown }>(
  messages: M[],
  retry: RetriedPrompt,
): M[] {
  return messages.flatMap((message) => {
    if (message.id === retry.dropMessageId) return [];
    if (message.id !== retry.promptId) return [message];
    const metadata = MessageMetadata.safeParse(message.metadata).data;
    const limitCarryOn = retry.at === null ? undefined : { at: retry.at, cause: retry.cause };
    return [{ ...message, metadata: { ...metadata, limitCarryOn } }];
  });
}
