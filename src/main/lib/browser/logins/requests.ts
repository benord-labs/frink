import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import type { LoginRequest } from '../../../../shared/types/login';
import { Listeners } from '../../../../shared/utils/listeners';
import type { BrowserPage, BrowserSession } from '../types';
import type { Login } from './store';

/** How long a login waits for the agent that asked for it. Then it has to ask again. */
const HELD_MS = 10 * 60_000;

/** Typed into the popup and not used yet. It is only ever in memory. */
export type GivenLogin = Login & { save: boolean };

/** Who asked, and for which site. A login goes to nobody else, nor one the site has to the form that
 * makes a new one. */
export type Asker = { chatId: string; subChatId: string; origin: string; isNew?: boolean };

type Open = Asker & {
  request: LoginRequest;
  sendsTo: string;
  close: () => void;
  unused: () => void;
};

const open = new Map<string, Open>();
const given = new Map<string, GivenLogin>();
const declined = new Set<string>();
const listeners = new Listeners();

const keyOf = ({ subChatId, origin, isNew }: Asker): string =>
  `${subChatId} ${origin}${isNew ? ' new' : ''}`;
const changed = () => listeners.forEach((listener) => listener());

/** What the popup has to ask, oldest first; at once and after every change. */
export function watchRequests(listener: (requests: LoginRequest[]) => void): () => void {
  const tell = () => listener([...open.values()].map(({ request }) => request));
  tell();
  return listeners.subscribe(tell);
}

type NewRequest = {
  asker: Asker;
  session: BrowserSession;
  page: BrowserPage;
  sendsTo: string;
  request: Omit<LoginRequest, 'id'>;
  /** Told once no login will come of this request. */
  unused: () => void;
};

/** Opens the popup until it is answered or the page is closed. */
export function openRequest(asked: NewRequest): void {
  const { asker, session, page, sendsTo, request, unused } = asked;
  const key = keyOf(asker);
  open.get(key)?.close();
  declined.delete(key);
  const unwatch = session.onState(() => {
    if (!session.pages.some(({ id }) => id === page.id)) open.get(key)?.close();
  });
  const close = () => {
    unwatch();
    open.delete(key);
    changed();
  };
  open.set(key, { ...asker, sendsTo, request: { ...request, id: randomUUID() }, close, unused });
  changed();
}

export function isOpen(asker: Asker): boolean {
  return open.has(keyOf(asker));
}

export function closeRequest(asker: Asker): void {
  const found = open.get(keyOf(asker));
  found?.close();
  found?.unused();
}

/** Settles once the owner answered or the request is gone, or after `ms`. */
export function untilAnswered(asker: Asker, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      stop();
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const stop = listeners.subscribe(() => {
      if (!isOpen(asker)) finish();
    });
    signal?.addEventListener('abort', finish, { once: true });
    if (!isOpen(asker) || signal?.aborted) finish();
  });
}

type Answer = Pick<GivenLogin, 'username' | 'password' | 'save'> | null;

/** The owner's answer, null for "not now". Gives who asked, or null when nobody asks any more. */
export function answerRequest(id: string, answer: Answer): Asker | null {
  const found = [...open.values()].find(({ request }) => request.id === id);
  if (!found) return null;
  const key = keyOf(found);
  if (answer) {
    const login = { ...answer, sendsTo: found.sendsTo };
    given.set(key, login);
    const expire = () => {
      if (given.get(key) !== login) return;
      given.delete(key);
      log.warn('[logins] the agent that asked never took the login');
      found.unused();
    };
    setTimeout(expire, HELD_MS).unref();
  } else {
    declined.add(key);
    found.unused();
  }
  found.close();
  return found;
}

/** Takes the login the owner typed; it can be taken once. */
export function takeGiven(asker: Asker): GivenLogin | null {
  const login = given.get(keyOf(asker)) ?? null;
  given.delete(keyOf(asker));
  return login;
}

export const hasGiven = (asker: Asker): boolean => given.has(keyOf(asker));
export const takeDeclined = (asker: Asker): boolean => declined.delete(keyOf(asker));
