import type { z } from 'zod';
import type { LoginRequest } from '../../../../shared/types/login';
import { isLoopbackHost, OPAQUE_ORIGIN } from '../../../../shared/lib/browser/origin';
import { notify } from '../../../windows/notice';
import { isBotHome, readProfile } from '../../bot/home/store';
import { botScope, readsOnly } from '../../bot/scope';
import {
  type Asker,
  canSaveLogins,
  closeRequest,
  type FormPlace,
  type FormSeen,
  type FormState,
  hasPageCode,
  isOpen,
  listLogins,
  type Login,
  lookForLogin,
  openRequest,
  readLogin,
  readyForLogin,
  resembledHost,
  saveLogin,
  type SignInEnd,
  signIn,
  stopWaiting,
  takeDeclined,
  takeGiven,
  untilAnswered,
} from '../../browser/logins';
import { isUnprovenHost } from '../../browser/safety/guest-policy';
import { getDatabase } from '../../db';
import type { McpToolResult } from '../tool-result';
import {
  type BrowserToolContext,
  type BrowserToolDeps,
  failure,
  isResult,
  movedResult,
  openPageEnv,
  type PageEnv,
  pageResult,
  regate,
  runAgentAction,
  textBlock,
} from './runtime';
import type { browserLoginInputSchema } from './owner-schemas';

/** Agents give up on a tool after about a minute, and signing in takes part of that. */
export const LOGIN_TIMING = { waitMs: 30_000 };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A login that did not work is not tried again on its own: that can lock the account. */
const RETRY_AFTER_MS = 10 * MINUTE;
/** One that seemed to work, yet the site asks again this soon, did not either. */
const BOUNCED_MS = MINUTE;
/** A wrong one can look as if it worked. So Frink sends a saved one by itself this often a day. */
const UNASKED_A_DAY = 3;

/** By site: the last time a login was sent, and when saved ones were sent without asking. */
const tried = new Map<string, { at: number; wentIn: boolean; unasked: number[] }>();

function hasJustFailed(origin: string): boolean {
  const last = tried.get(origin);
  if (!last) return false;
  const now = Date.now();
  const since = (ms: number) => last.unasked.filter((at) => now - at < ms).length;
  const isBounced = now - last.at < (last.wentIn ? BOUNCED_MS : RETRY_AFTER_MS);
  return isBounced || since(RETRY_AFTER_MS) > 0 || since(DAY) >= UNASKED_A_DAY;
}

function noteTry(origin: string, isUnasked: boolean): void {
  const at = Date.now();
  const earlier = tried.get(origin)?.unasked.filter((one) => at - one < DAY) ?? [];
  // One the owner has just typed starts the count again.
  tried.set(origin, { at, wentIn: false, unasked: isUnasked ? [...earlier, at] : [] });
}

function noteEnd(origin: string, wentIn: boolean): void {
  const last = tried.get(origin);
  if (last) tried.set(origin, { ...last, at: Date.now(), wentIn });
}

const ON_THE_PAGE =
  'The user has to do that on the page themselves: call browser_hand_over, or bot_ask in a job.';
const SAID: Readonly<Record<SignInEnd, string>> = {
  sent: 'Frink typed the login and sent it. Take a snapshot to see whether it worked before you go on.',
  wrong:
    'The login probably did not work: the page still asks for it, or shows an error. Call browser_login once more, and Frink asks the user to type it again.',
  slow: 'Frink typed the login and sent it, and the site has not answered yet. Wait a little, then take a snapshot.',
  asked:
    'Frink typed the login and sent it, and the site asked something in a box of the browser. Frink closed it with "Cancel", so that the login does not stay in the page behind it, and did not save the login. Take a snapshot to see whether you are signed in. If the site asks the same again, the user has to sign in on the page themselves.',
  code: `The site asks for a code. ${ON_THE_PAGE}`,
  new: 'The site asks for a new password now. Call browser_login again with newPassword true, and Frink asks the user to choose one.',
  unfinished:
    'The rest of this form is not filled in yet, or has something the site does not accept. Fill in everything except the password, then call browser_login again: Frink types the password and sends the form.',
  several: `This page has more than one password field. If all of them are for one new password, call browser_login again with newPassword true. If one is for the current password: ${ON_THE_PAGE}`,
  unclear:
    'Frink typed the new password and sent the form, and the site shows a page with a password field. Take a snapshot to see which: the page to sign in on with the new password, or the same form with what is wrong.',
  none: 'This page has no login form that Frink can fill in. It may open behind a button. If it is in a frame, or there are only buttons such as "Sign in with Google", or a passkey, the user has to sign in on the page themselves.',
  moved:
    'The page is on another site now. If that is still part of signing in, call browser_login again there.',
  elsewhere:
    'The form now sends to another site than before, so Frink typed nothing. Call browser_login again, and Frink shows the user where it goes.',
  stuck: `Frink found no button that sends the form, so it emptied it again. ${ON_THE_PAGE}`,
  astray: `The page tried to send the login to another site than Frink had shown the user, so Frink stopped it and did not save the login. Do not try again here. ${ON_THE_PAGE}`,
  tab: `The site wants to go on in a new window or tab, and Frink lets none open while a login it typed is on the page. Frink did not save the login. ${ON_THE_PAGE}`,
  echoed:
    'Frink sent the login, but the page that came back held the password, so Frink left it and did not save the login. Open the page you need by its address to see whether you are signed in.',
};
/** What is different when it was a new password. */
const SAID_OF_NEW: Partial<typeof SAID> = {
  sent: 'Frink typed the new password and sent the form. Take a snapshot to see whether it worked before you go on.',
  wrong:
    'The site probably did not take the new password: the page still asks for one, or shows an error. Take a snapshot to see why. Put right what you can, then call browser_login again, and Frink asks the user for another password.',
  slow: 'Frink typed the new password and sent the form, and the site has not answered yet. Wait a little, then take a snapshot.',
  several: `This page has more than one kind of password field, such as the current password beside a new one. ${ON_THE_PAGE}`,
  none: 'This page has no field for a new password that Frink can fill in. If it asks for something else first, such as an email address, fill that in and go on to the password, then call browser_login again. If the form is in a frame, the user has to fill it in on the page themselves.',
};
const said = (end: SignInEnd, isNew = false): string => (isNew && SAID_OF_NEW[end]) || SAID[end];
const WENT_IN: ReadonlySet<SignInEnd> = new Set(['sent', 'code']);
const MAY_BE_IN: ReadonlySet<SignInEnd> = new Set(['slow', 'unclear']);

const NOT_NOW =
  'The user chose not to give a login for this site. Do not ask for it again unless they tell you to.';

function waitingText(ctx: BrowserToolContext, isNew?: boolean): string {
  const next = botScope(ctx.subChatId)
    ? 'Call bot_ask with kind sign_in now.'
    : 'End your turn now with one line on what you wait for.';
  const wanted = isNew ? 'a new password' : 'the login';
  return `Frink asked the user for ${wanted}, and they have not typed it yet. ${next} Frink starts you again once they have; then call browser_login again${isNew ? ' with newPassword true' : ''}. Never ask for a password in the chat.`;
}

/** What was sent to a site, with new passwords apart: one that was refused says nothing of a login. */
const triedKey = ({ origin, isNew }: FormPlace): string => (isNew ? `new ${origin}` : origin);

/** Why no login may go to this site. */
function distrust(origin: string): string | null {
  const { protocol, host, hostname } = new URL(origin);
  if (protocol !== 'https:' && !isLoopbackHost(hostname)) {
    return 'This site is not encrypted, so anyone on the way could read a password. Frink types none here.';
  }
  if (isUnprovenHost(host)) {
    return `This site could not prove who it is, and the user opened it anyway. ${ON_THE_PAGE}`;
  }
  return null;
}

/** Why neither Frink nor the owner may type a secret into this page, whatever its form looks like. */
export function refusal({ ctx, session, page, origin }: PageEnv): string | null {
  const scope = botScope(ctx.subChatId);
  // A task of the owner's that only reads may have to sign in to see what is theirs.
  const isKeptOut = scope && (scope.isSignedOut || (readsOnly(scope) && !scope.onlyReads));
  if (isKeptOut) return 'This job may not sign in anywhere.';
  if (ctx.isFlowDrivenTurn) return 'A Flow cannot ask for a login.';
  if (!origin || origin === OPAQUE_ORIGIN) return SAID.none;
  const distrusted = distrust(origin);
  if (distrusted) return distrusted;
  const other = session.pages.find(
    (one) => one !== page && hasPageCode(one) && new URL(one.state().url).origin === origin,
  );
  return other
    ? `You ran a script in page ${other.id} of the same site, which could read this one. Close that page first.`
    : null;
}

export function askedBy({ chatId, subChatId }: BrowserToolContext): string {
  const db = getDatabase();
  const isBot = botScope(subChatId) !== undefined || isBotHome(db, chatId);
  return isBot ? readProfile(db).name : 'Your agent';
}

function requestFor(
  { ctx, session, page }: PageEnv,
  asker: Asker,
  { state, sendsTo, username }: FormSeen,
): Parameters<typeof openRequest>[0] {
  const { host, hostname } = new URL(asker.origin);
  const known = listLogins(getDatabase()).map((login) => login.host);
  const isNew = asker.isNew ?? false;
  const request: Omit<LoginRequest, 'id'> = {
    askedBy: askedBy(ctx),
    host,
    resembles: known.includes(host) ? null : resembledHost(host, known),
    sendsTo: sendsTo === asker.origin ? null : new URL(sendsTo).host,
    isLocal: isLoopbackHost(hostname),
    isNew,
    replaces: isNew && known.includes(host),
    asksUsername: state !== 'password' && !username,
    hasFailed: hasJustFailed(triedKey(asker)),
    canSave: canSaveLogins(),
  };
  return { asker, session, page, sendsTo, request, unused: () => void stopWaiting(page) };
}

export function announce(says: { askedBy: string; body: string }, chatId: string): void {
  const show = () =>
    void import('../../../windows/tray').then(({ showFrinkAt }) => showFrinkAt({ chatId }));
  notify({ title: says.askedBy, body: says.body }, show, { sound: 'needsYou' });
}

/** The saved login, unless it just failed or the form asks for more or sends elsewhere than it did. */
function savedFor(origin: string, { state, sendsTo }: FormSeen): Login | null {
  if (hasJustFailed(origin)) return null;
  const login = readLogin(getDatabase(), origin);
  const isEnough = login?.sendsTo === sendsTo && (login.username !== '' || state === 'password');
  return isEnough ? login : null;
}

type LoginFound = { login: Login; save: boolean; isUnasked: boolean };
type Found = LoginFound | { none: string };

/** A login the owner saved or just typed, else asks for one. */
async function findLogin(env: PageEnv, asker: Asker, seen: FormSeen): Promise<Found> {
  const { ctx } = env;
  const given = () => {
    const login = takeGiven(asker);
    return login && { login, save: login.save, isUnasked: false };
  };
  const early = given();
  if (early) return early;
  if (takeDeclined(asker)) return { none: NOT_NOW };
  const saved = asker.isNew ? null : savedFor(asker.origin, seen);
  if (saved) return { login: saved, save: false, isUnasked: true };
  if (!isOpen(asker)) {
    const opened = requestFor(env, asker, seen);
    openRequest(opened);
    const { askedBy: name, host, isNew } = opened.request;
    const body = isNew ? `Choose a password for ${host}` : `I need your login for ${host}`;
    announce({ askedBy: name, body }, ctx.chatId);
  }
  await untilAnswered(asker, LOGIN_TIMING.waitMs, ctx.abortSignal);
  if (ctx.abortSignal?.aborted) closeRequest(asker);
  ctx.abortSignal?.throwIfAborted();
  if (takeDeclined(asker)) return { none: NOT_NOW };
  return (
    given() ?? { none: isOpen(asker) ? waitingText(ctx, asker.isNew) : 'The page was closed.' }
  );
}

/** Whether what a form sends is safe on its way: encrypted, or never off this computer. */
function isSafeWay(origin: string, sendsTo: string): boolean {
  const { protocol, host, hostname } = new URL(sendsTo);
  if (protocol === 'https:') return !isUnprovenHost(host);
  return isLoopbackHost(hostname) && !origin.startsWith('https:');
}

type Form = 'both' | 'username' | 'password' | 'new' | 'unfinished';
const isForm = (state: FormState): state is Form =>
  /^(both|username|password|new|unfinished)$/.test(state);

/** Why this form gets no login; null when it can be filled in, now or once the rest of it is. */
function unfillable({ origin, isNew }: FormPlace, { state, sendsTo }: FormSeen): string | null {
  if (state === 'sent' || state === 'refused') return SAID.none;
  if (!isForm(state)) return said(state, isNew);
  return isSafeWay(origin, sendsTo)
    ? null
    : 'This form sends without encryption, or to a site that could not prove who it is, so Frink types nothing in it.';
}

const REOPEN =
  'To keep the login safe, Frink loaded this page again, and that closed the login form. Open the form again, then call browser_login.';

/** The page and its form, once no agent has code in it. Why there is none, otherwise. */
async function cleanForm(
  env: PageEnv,
  place: FormPlace,
): Promise<{ env: PageEnv; seen: FormSeen } | McpToolResult> {
  const { origin, isNew } = place;
  const before = await lookForLogin(env.page, origin, isNew);
  const why = unfillable(place, before);
  if (why) return failure(why);
  const run = await runAgentAction(env, { caption: () => 'Signing in' }, (signal) =>
    readyForLogin(env.page, origin, signal),
  );
  if (!run.ok) return failure(run.message);
  if (!run.value) return { env, seen: before };
  const landed = await regate(env);
  if (isResult(landed)) return movedResult(env, SAID.moved, landed);
  const seen = await lookForLogin(env.page, origin, isNew);
  const whyNow = seen.state === 'none' ? null : unfillable(place, seen);
  return whyNow ? failure(whyNow) : { env: landed, seen };
}

const JUST_USED =
  'Another chat has just used the saved login for this site, and all chats share one browser, so you may be signed in already. Load the page again to see. If it still asks, call browser_login again, and Frink asks the user.';

/** Saves what the owner just typed, once it worked. Nobody may remember a password made for this, so
 * one the site may have taken is kept as well, also when the owner stopped it on its way. */
function keepLogin({ origin, isNew }: Asker, { login, save }: LoginFound, end?: SignInEnd): void {
  const db = getDatabase();
  const mayBeIn = isNew && (!end || MAY_BE_IN.has(end)) && !readLogin(db, origin);
  const { username, password, sendsTo } = login;
  if (save && ((end && WENT_IN.has(end)) || mayBeIn)) {
    saveLogin(db, origin, { username, password, sendsTo });
  }
}

/** Types it in and sends it. */
async function useLogin(
  env: PageEnv,
  asker: Asker,
  place: FormPlace,
  found: LoginFound,
): Promise<McpToolResult> {
  const { origin, isNew = false } = asker;
  const key = triedKey(asker);
  let refused: string | null = null;
  const caption = () => (isNew ? 'Entering the new password' : 'Signing in');
  const run = await runAgentAction(env, { caption }, async (signal) => {
    // Since this was last checked, the agent may have run a script in another page of this site, or
    // another chat may have used the saved login.
    refused = refusal(env) ?? (found.isUnasked && hasJustFailed(key) ? JUST_USED : null);
    if (refused) return null;
    noteTry(key, found.isUnasked);
    let end: SignInEnd | undefined;
    try {
      end = await signIn(env.page, origin, found.login, signal, place.isNew);
      return end;
    } finally {
      keepLogin(asker, found, end);
    }
  });
  if (!run.ok) return failure(run.message);
  if (!run.value) return failure(refused ?? SAID.none);
  const wentIn = WENT_IN.has(run.value);
  noteEnd(key, wentIn);
  const landed = await regate(env);
  if (isResult(landed)) return movedResult(env, said(run.value, isNew), landed);
  const isError = !wentIn && run.value !== 'asked' && !MAY_BE_IN.has(run.value);
  return pageResult(landed, [textBlock(said(run.value, isNew))], { isError, unbound: true });
}

/** Signs in to the site a page shows, or gives it a new password. The agent hears how it went, never
 * what was typed. */
export async function browserLogin(
  input: z.output<typeof browserLoginInputSchema>,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const { origin } = env;
  const refused = refusal(env);
  if (refused || !origin) return failure(refused ?? SAID.none);
  const asker: Asker = { ...ctx, origin };
  const place = { origin, isNew: input.newPassword };
  // Loaded again for each call, a form that has more in it than a login would never get filled in.
  let isFilling = false;
  try {
    const clean = await cleanForm(env, place);
    if (isResult(clean)) return clean;
    const { state, username } = clean.seen;
    asker.isNew = state === 'new';
    isFilling = state === 'unfinished' || (state === 'none' && input.newPassword === true);
    if (state === 'unfinished') return failure(SAID.unfinished);
    if (state === 'none') return failure(REOPEN);
    const found = await findLogin(clean.env, asker, clean.seen);
    if ('none' in found) return failure(found.none);
    const login = { ...found.login, username: found.login.username || (username ?? '') };
    return await useLogin(clean.env, asker, place, { ...found, login });
  } finally {
    // The page was made ready for a login. Only an open popup can still bring one.
    const isAwaited = isOpen(asker) || isOpen({ ...asker, isNew: !asker.isNew });
    if (!isAwaited && !isFilling) void stopWaiting(env.page);
  }
}

export function forgetTriedForTests(): void {
  tried.clear();
}
