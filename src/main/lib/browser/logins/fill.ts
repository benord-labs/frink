import { setTimeout as sleep } from 'node:timers/promises';
import type { HandlerDetails } from 'electron';
import { BrowserCdp, PageNavigatedError } from '../driver';
import { openIsolatedWorld } from '../driver/cdp-wire';
import { settle } from '../driver/settle';
import { withoutPopups } from '../safety/guest-policy';
import { mayBeOfflineCopy } from '../safety/offline-copies';
import type { BrowserPage } from '../types';
import { type FormAsk, type FormSeen, type FormState, loginForm } from './login-form';
import { keepOnItsWay, tabTakes } from './on-its-way';
import { hasPageCode, noteTyped, withoutPageCode } from './page-code';
import { hideFromAgents, isTelling } from './scrub';
import type { Login } from './store';

const PAGE_FUNCTION = loginForm.toString();
/** How long a site has to answer one step: past it, the tool call would run out of time. */
const ANSWER_MS = 8_000;
const POLL_MS = 150;
const STEADY_MS = 1_000;

/** `wrong`: the page still asks for the password. `slow`: the site had not answered in time. `echoed`: the site gave it back, so the page is gone. `astray`: it was on its way to a place its owner had not been shown, and was stopped. `tab`: it needs a new window or tab, and gets none. */
export type SignInEnd =
  | Exclude<FormState, Fillable | 'refused'>
  | 'wrong'
  | 'slow'
  | 'echoed'
  | 'astray'
  | 'tab';

/** Asks the document the page shows now, whichever that is: the function checks the site itself. */
async function ask(cdp: BrowserCdp, question: FormAsk): Promise<FormSeen> {
  const executionContextId = await openIsolatedWorld(cdp, 'frink-login');
  const { result } = await cdp.send<{ result: { value?: FormSeen } }>('Runtime.callFunctionOn', {
    functionDeclaration: PAGE_FUNCTION,
    executionContextId,
    arguments: [{ value: question }],
    awaitPromise: true,
    returnByValue: true,
  });
  // What a script threw could quote what it was given.
  if (!result.value) throw new Error('The page could not be read.');
  return result.value;
}

/** What the page asks for now. */
export function lookForLogin(page: BrowserPage, origin: string): Promise<FormSeen> {
  const cdp = BrowserCdp.for(page.webContents);
  return cdp.exclusive(() => ask(cdp, { do: 'look', origin }));
}

type Fillable = 'both' | 'username' | 'password';
const isFillable = (state: FormState | 'slow'): state is Fillable =>
  state === 'both' || state === 'username' || state === 'password';

/** What the page shows now; null while that can't be said, 'slow' where it waits for a choice. */
async function shownNow(cdp: BrowserCdp, origin: string): Promise<FormState | 'slow' | null> {
  if (cdp.pendingDialog) {
    // One that gives a choice is not Frink's to answer. Behind an alert, the page shows how it went.
    if (cdp.pendingDialog.type !== 'alert') return 'slow';
    await cdp.handleDialog(true).catch(() => undefined);
    return null;
  }
  // A page on its way out answers nothing; the next one will.
  const now = cdp.loading ? null : await ask(cdp, { do: 'look', origin }).catch(() => null);
  return now && now.state;
}

/** What the page shows once that is something new and stays so; null when nothing new came. Many
 * sites blank the form for a moment, then show it again with an error. */
async function answerTo(
  cdp: BrowserCdp,
  origin: string,
  before: { state: FormState; navGen: number },
  signal: AbortSignal,
): Promise<FormState | 'slow' | null> {
  const deadline = Date.now() + ANSWER_MS;
  let latest = { state: before.state, navGen: before.navGen, since: 0 };
  const isNew = () => latest.navGen !== before.navGen || latest.state !== before.state;
  while (Date.now() < deadline) {
    await sleep(POLL_MS, undefined, { signal });
    const { navGen } = cdp;
    const state = await shownNow(cdp, origin);
    if (state === 'slow') return state;
    if (!state) continue;
    if (latest.navGen !== navGen || latest.state !== state) {
      latest = { state, navGen, since: Date.now() };
    } else if (isNew() && Date.now() - latest.since >= STEADY_MS) return latest.state;
  }
  if (cdp.loading) return 'slow';
  return isNew() ? latest.state : null;
}

type Step = { before: FormState; sent: boolean; state: FormState | 'slow' | null };

/** One screen: fills it in, sends it, waits for the answer, and leaves its fields empty. */
async function fillStep(
  page: BrowserPage,
  origin: string,
  login: Login,
  signal: AbortSignal,
): Promise<Step> {
  const cdp = BrowserCdp.for(page.webContents);
  const { state: before } = await ask(cdp, { do: 'look', origin });
  signal.throwIfAborted();
  const { navGen } = cdp;
  noteTyped(page);
  try {
    const { state } = await ask(cdp, { do: 'fill', origin, ...login });
    if (state !== 'sent') return { before, sent: false, state };
    const answer = await answerTo(cdp, origin, { state: before, navGen }, signal);
    return { before, sent: true, state: answer };
  } finally {
    if (cdp.navGen === navGen) await ask(cdp, { do: 'clear', origin }).catch(() => undefined);
  }
}

function endOf({ before, sent, state }: Step): SignInEnd {
  if (state === null || state === 'refused' || isFillable(state)) return 'wrong';
  // A page for a new password comes after a right login, and after a wrong one.
  if (!sent || state === 'code' || state === 'slow' || state === 'new') return state;
  // Sent on to another site from the name alone, which then asks for the password.
  return state === 'moved' && before === 'username' ? 'moved' : 'sent';
}

async function runSteps(
  page: BrowserPage,
  origin: string,
  login: Login,
  signal: AbortSignal,
): Promise<SignInEnd> {
  let step = await fillStep(page, origin, login, signal);
  const wantsPassword = step.state === 'password' || step.state === 'both';
  if (step.before === 'username' && wantsPassword) {
    step = await fillStep(page, origin, login, signal);
  }
  return endOf(step);
}

/** Whether the page holds the password the site was given. Its page then makes way for an empty one.
 * So does an answer still on its way when the sign-in was cut short, as nobody would look at it. */
async function leaveEcho(
  page: BrowserPage,
  origin: string,
  password: string,
  isCut: boolean,
): Promise<boolean> {
  const cdp = BrowserCdp.for(page.webContents);
  const isComing = isCut && cdp.loading;
  if (!isComing && !isTelling(password)) return false;
  const look = () => ask(cdp, { do: 'echoes', origin, password }).catch(() => null);
  if (!isComing && (await look())?.state !== 'sent') return false;
  await page.navigate('about:blank');
  return true;
}

/** By page: the document Frink last loaded from the site itself, past any stored copy. */
const afresh = new WeakMap<BrowserPage['webContents'], number>();

const skipStored = (page: BrowserPage, bypass: boolean) =>
  BrowserCdp.for(page.webContents).send('Network.setBypassServiceWorker', { bypass });

/** Lets a site use the copies it stored again. The next login then needs a page loaded afresh. */
async function letStored(page: BrowserPage): Promise<void> {
  afresh.delete(page.webContents);
  await skipStored(page, false).catch(() => undefined);
}

/** For a page that got ready and then got no login. It waits for one that is being typed. */
export async function stopWaiting(page: BrowserPage): Promise<void> {
  if (page.webContents.isDestroyed()) return;
  await BrowserCdp.for(page.webContents).exclusive(() => letStored(page));
}

/** Loads a page again if code of an agent could be in what it shows: left there by a script or a
 * popup, or in a copy its site stored. Says whether it did. */
async function loadIfTouched(
  page: BrowserPage,
  origin: string,
  wasReached: boolean,
  signal: AbortSignal,
): Promise<boolean> {
  const cdp = BrowserCdp.for(page.webContents);
  const { navGen } = cdp;
  const isStored =
    mayBeOfflineCopy(page.webContents.session, origin) && afresh.get(page.webContents) !== navGen;
  if (!wasReached && !isStored && !hasPageCode(page)) return false;
  page.reload();
  await settle(cdp, navGen, null, signal);
  if (cdp.navGen === navGen) throw new PageNavigatedError();
  afresh.set(page.webContents, cdp.navGen);
  return true;
}

/** Runs `work` while no agent can reach the page: no script, no popup, no stored copy. `last` runs
 * before another call gets its turn at the page, as that one may skip stored copies too. */
function outOfReach<T>(
  page: BrowserPage,
  signal: AbortSignal,
  work: (wasReached: boolean) => Promise<T>,
  {
    refused,
    last,
  }: { refused?: (details: HandlerDetails) => void; last?: () => Promise<void> } = {},
): Promise<T> {
  const alone = async () => {
    await skipStored(page, true);
    try {
      return await withoutPageCode(() => withoutPopups(page.webContents, work, refused));
    } finally {
      await last?.();
    }
  };
  return BrowserCdp.for(page.webContents).exclusive(alone, signal);
}

/** Makes a page safe to type in before its owner is asked, and says whether it was loaded again. It
 * skips stored copies until `signIn` or `stopWaiting`. */
export function readyForLogin(
  page: BrowserPage,
  origin: string,
  signal: AbortSignal,
): Promise<boolean> {
  return outOfReach(page, signal, (wasReached) => loadIfTouched(page, origin, wasReached, signal));
}

/** Types a login into a page of its site and sends it. No agent can look at the page or run code in
 * it meanwhile, and what it finds afterwards no longer holds the password. */
export function signIn(
  page: BrowserPage,
  origin: string,
  login: Login,
  signal: AbortSignal,
): Promise<SignInEnd> {
  hideFromAgents(login);
  const origins = [...new Set([origin, login.sendsTo])];
  const tabs: Array<ReturnType<typeof tabTakes>> = [];
  const work = async (wasReached: boolean): Promise<SignInEnd> => {
    await loadIfTouched(page, origin, wasReached, signal);
    const cdp = BrowserCdp.for(page.webContents);
    let done: { value: SignInEnd; isStopped: boolean } | null = null;
    let isEchoed = false;
    try {
      done = await keepOnItsWay(cdp, login, origins, () => runSteps(page, origin, login, signal));
    } finally {
      // Also after a stop or an error: the answer to a login may repeat the password, and the
      // browser keeps answers on disk.
      isEchoed = await leaveEcho(page, origin, login.password, !done).finally(() =>
        page.webContents.session.clearData({ dataTypes: ['cache'], origins }),
      );
    }
    const { value: end, isStopped } = done;
    if (isStopped || tabs.includes('login elsewhere')) return 'astray';
    if (isEchoed) return 'echoed';
    const needsTab = end === 'wrong' || end === 'slow' ? tabs.length > 0 : tabs.includes('login');
    return needsTab ? 'tab' : end;
  };
  // A new tab would be past every check here, so the page gets none.
  const noteTab = (details: HandlerDetails) => tabs.push(tabTakes(details, login, origins));
  return outOfReach(page, signal, work, { refused: noteTab, last: () => letStored(page) });
}
