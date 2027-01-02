import { setTimeout as sleep } from 'node:timers/promises';
import type { HandlerDetails } from 'electron';
import { captureMainMessage } from '../../sentry/init';
import { BrowserCdp, PageNavigatedError } from '../driver';
import { openIsolatedWorld } from '../driver/cdp-wire';
import { settle, watchRequests, type RequestWatch } from '../driver/settle';
import { withoutPopups } from '../safety/guest-policy';
import { mayBeOfflineCopy } from '../safety/offline-copies';
import type { BrowserPage } from '../types';
import {
  type FormAsk,
  type FormPlace,
  type FormSeen,
  type FormState,
  loginForm,
} from './login-form';
import { keepOnItsWay, tabTakes } from './on-its-way';
import { hasPageCode, noteTyped, withoutPageCode } from './page-code';
import { hideFromAgents, isTelling } from './scrub';
import type { Login } from './store';

const PAGE_FUNCTION = loginForm.toString();
/** How long a site has to answer one step: past it, the tool call would run out of time. */
const ANSWER_MS = 8_000;
const POLL_MS = 150;
const STEADY_MS = 1_000;
/** Past this, a page is too busy to say what it shows. */
const LOOK_MS = 3_000;
/** How long a page that keeps opening boxes has to let its fields be emptied. */
const CLEAR_MS = 5_000;
/** How long one try to leave a page may take. */
const LEAVE_MS = 2_000;
/** How a page that stays asks its site whether a login is right. */
const ASKED_BY_SCRIPT = new Set(['XHR', 'Fetch']);

/** `wrong`: the page still asks for the password. `slow`: the site had not answered in time. `asked`: it asked something in a box, which got "Cancel". `echoed`: the site gave it back, so the page is gone. `astray`: it was on its way to a place its owner had not been shown, and was stopped. `tab`: it needs a new window or tab, and gets none. `unclear`: after a new password came a page with password fields, which can be for signing in or the same form again. */
export type SignInEnd =
  | Exclude<FormState, Fillable | 'refused'>
  | 'wrong'
  | 'slow'
  | 'asked'
  | 'echoed'
  | 'astray'
  | 'tab'
  | 'unclear';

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

function askInTime(cdp: BrowserCdp, question: FormAsk): Promise<FormSeen> {
  const late = sleep(LOOK_MS, undefined, { ref: false }).then(() => {
    throw new Error('The page took too long to answer.');
  });
  return Promise.race([ask(cdp, question), late]);
}

/** The same for a page that may open a box: it answers nothing until that is closed. */
function askUnlessBox(cdp: BrowserCdp, question: FormAsk): Promise<FormSeen> {
  let stop: () => void = () => undefined;
  const opened = new Promise<never>((_, reject) => {
    stop = cdp.on((method) => {
      if (method === 'Page.javascriptDialogOpening') reject(new Error('The page opened a box.'));
    });
  });
  return Promise.race([askInTime(cdp, question), opened]).finally(() => stop());
}

/** Closes the box a page has open, with "Cancel" where it gives a choice. */
async function closeBox(cdp: BrowserCdp): Promise<void> {
  if (!cdp.pendingDialog) return;
  // Here "Cancel" would mean to stay.
  const isLeaving = cdp.pendingDialog.type === 'beforeunload';
  await cdp.handleDialog(isLeaving).catch(() => undefined);
}

/** Closes each box the moment it opens, so that a row of them is over at once. */
async function withoutBoxes<T>(cdp: BrowserCdp, work: () => Promise<T>): Promise<T> {
  const stop = cdp.on((method) => {
    if (method === 'Page.javascriptDialogOpening') void closeBox(cdp);
  });
  try {
    await closeBox(cdp);
    return await work();
  } finally {
    stop();
  }
}

/** Shows an empty page instead. A box that opens just then can hold that up, so it tries again,
 * and says so when it never could. */
async function leave(page: BrowserPage): Promise<void> {
  const deadline = Date.now() + ANSWER_MS;
  let hasLeft = false;
  do {
    const left = page.navigate('about:blank').then(
      () => true,
      () => sleep(POLL_MS, false),
    );
    hasLeft = await Promise.race([left, sleep(LEAVE_MS, false, { ref: false })]);
  } while (!hasLeft && Date.now() < deadline);
  if (hasLeft) return;
  // Without the site or the login: the report leaves this computer.
  captureMainMessage('A login page could be neither emptied nor left', 'warning', {
    surface: 'browser-login',
  });
  throw new Error('The page could not be emptied or left. It may still hold the login.');
}

/** What the page asks for now. */
export function lookForLogin(
  page: BrowserPage,
  origin: string,
  isNew?: boolean,
): Promise<FormSeen> {
  const cdp = BrowserCdp.for(page.webContents);
  return cdp.exclusive(() => ask(cdp, { do: 'look', origin, isNew }));
}

type Fillable = 'both' | 'username' | 'password';
const isFillable = (state: Step['state']): state is Fillable =>
  state === 'both' || state === 'username' || state === 'password';

/** What the page shows now; null while that can't be said. `busy`: what Frink filled in is greyed
 * out. `closed`: a box was in front of it. `asked`: one that gives a choice still is. */
async function shownNow(
  cdp: BrowserCdp,
  place: FormPlace,
): Promise<FormState | 'busy' | 'closed' | 'asked' | null> {
  if (cdp.pendingDialog) {
    // Behind an alert, the page shows how it went.
    if (cdp.pendingDialog.type !== 'alert') return 'asked';
    await closeBox(cdp);
    return 'closed';
  }
  // A page on its way out answers nothing; the next one will.
  const now = cdp.loading
    ? null
    : await askUnlessBox(cdp, { do: 'look', ...place }).catch(() => null);
  return now?.isBusy ? 'busy' : now && now.state;
}

interface Shown {
  state: FormState | 'busy';
  navGen: number;
}

const isNew = (shown: Shown, before: Shown) =>
  shown.navGen !== before.navGen || shown.state !== before.state;

/** The form is gone, or greyed out, on the page that had it. It may come back with an error. */
const isAway = (shown: Shown, before: Shown) =>
  shown.state === 'busy' || (shown.state === 'none' && shown.navGen === before.navGen);

const mayComeBack = (shown: Shown, before: Shown, requests: RequestWatch) =>
  shown.state === 'busy' || (isAway(shown, before) && requests.isLoading());

function readAnswer(shown: Shown, before: Shown, isSteady: boolean): Step['state'] {
  // Gone only at the last moment says as little as a page still on its way.
  const isOpen = !isSteady && isAway(shown, before);
  if (shown.state === 'busy' || isOpen) return 'slow';
  return isNew(shown, before) ? shown.state : null;
}

/** What the page shows once that is something new and stays so; null when nothing new came. Many
 * sites blank the form for a moment, then show it again with an error. */
async function answerTo(
  cdp: BrowserCdp,
  place: FormPlace,
  before: { state: FormState; navGen: number },
  requests: RequestWatch,
  signal: AbortSignal,
): Promise<Step['state']> {
  const deadline = Date.now() + ANSWER_MS;
  let latest: Shown = before;
  let since = 0;
  let isSteady = false;
  while (!isSteady && Date.now() < deadline) {
    await sleep(POLL_MS, undefined, { signal });
    const { navGen } = cdp;
    const state = await shownNow(cdp, place);
    if (state === 'asked') return state;
    if (!state) continue;
    const isChange = state !== 'closed' && isNew({ state, navGen }, latest);
    if (isChange) latest = { state, navGen };
    // The page did nothing while its box was open, and it may ask its server twice.
    const isMoving = isChange || state === 'closed' || mayComeBack(latest, before, requests);
    if (isMoving) since = Date.now();
    else isSteady = isNew(latest, before) && Date.now() - since >= STEADY_MS;
  }
  return cdp.loading ? 'slow' : readAnswer(latest, before, isSteady);
}

type Step = { before: FormState; sent: boolean; state: FormState | 'slow' | 'asked' | null };

/** Empties every field that holds the login. Nothing can be emptied behind a box, so those are closed.
 * It looks until no field has the login; a page that keeps it makes way for an empty one. */
function emptyFields(
  page: BrowserPage,
  origin: string,
  password: string,
  navGen: number,
): Promise<void> {
  const cdp = BrowserCdp.for(page.webContents);
  return withoutBoxes(cdp, async () => {
    const deadline = Date.now() + CLEAR_MS;
    do {
      const isEmpty = await askInTime(cdp, { do: 'clear', origin, password }).then(
        ({ state }) => state === 'none',
        () => false,
      );
      // The next page has none of it.
      if (isEmpty || cdp.navGen !== navGen) return;
      await sleep(POLL_MS);
    } while (Date.now() < deadline);
    await leave(page);
  });
}

/** One screen: fills it in, sends it, waits for the answer, and leaves its fields empty. */
async function fillStep(
  page: BrowserPage,
  place: FormPlace,
  login: Login,
  signal: AbortSignal,
): Promise<Step> {
  const cdp = BrowserCdp.for(page.webContents);
  const { state: before } = await ask(cdp, { do: 'look', ...place });
  signal.throwIfAborted();
  const { navGen } = cdp;
  const requests = watchRequests(cdp, ASKED_BY_SCRIPT);
  noteTyped(page);
  try {
    const { state } = await ask(cdp, { do: 'fill', ...login, ...place });
    if (state !== 'sent') return { before, sent: false, state };
    const answer = await answerTo(cdp, place, { state: before, navGen }, requests, signal);
    return { before, sent: true, state: answer };
  } finally {
    requests.stop();
    if (cdp.navGen === navGen) await emptyFields(page, place.origin, login.password, navGen);
  }
}

/** What does not say whether the site took the login, or asks for more. */
const OPEN_ENDS: ReadonlySet<Step['state']> = new Set([
  'code',
  'slow',
  'asked',
  'new',
  'unfinished',
  'several',
]);

function endOf({ before, sent, state }: Step): SignInEnd {
  if (state === null || state === 'refused' || isFillable(state)) return 'wrong';
  // A page for a new password, also beside the current one, comes after a right login and a wrong one.
  if (!sent || OPEN_ENDS.has(state)) return state;
  // Sent on to another site from the name alone, which then asks for the password.
  return state === 'moved' && before === 'username' ? 'moved' : 'sent';
}

/** The same for a new password. A page to sign in on often follows one that was taken. */
function endOfNew({ sent, state }: Step): SignInEnd {
  if (!sent) return state === null || state === 'refused' || isFillable(state) ? 'wrong' : state;
  if (state === null || state === 'refused' || state === 'new' || state === 'unfinished') {
    return 'wrong';
  }
  // It can offer to sign in and to join, or ask for more beside what it did not take.
  if (state === 'several') return 'unclear';
  return isFillable(state) || !OPEN_ENDS.has(state) ? 'sent' : state;
}

/** Whether a page shows a password field that only its opener called a new one, or can't be read. */
async function isUnmarked(cdp: BrowserCdp, origin: string): Promise<boolean> {
  const seen = await askInTime(cdp, { do: 'look', origin }).catch(() => null);
  return seen === null || isFillable(seen.state);
}

async function runSteps(
  page: BrowserPage,
  place: FormPlace,
  login: Login,
  signal: AbortSignal,
): Promise<SignInEnd> {
  const cdp = BrowserCdp.for(page.webContents);
  const { navGen } = cdp;
  let step = await fillStep(page, place, login, signal);
  if (step.before === 'new') {
    const isNextPage = cdp.navGen !== navGen;
    // The page alone said it was a new one, and it may be saying something else of the same form.
    if (!isNextPage && !place.isNew && isFillable(step.state)) return 'unclear';
    const isSame = step.state === 'new' && isNextPage && (await isUnmarked(cdp, place.origin));
    return isSame ? 'unclear' : endOfNew(step);
  }
  const wantsPassword = step.state === 'password' || step.state === 'both';
  if (step.before === 'username' && wantsPassword) {
    step = await fillStep(page, place, login, signal);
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
  await withoutBoxes(cdp, () => leave(page));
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

/** Types a login, or a new password, into a page of its site and sends it. No agent can look at the
 * page or run code in it meanwhile, and what it finds afterwards no longer holds the password. */
export function signIn(
  page: BrowserPage,
  origin: string,
  login: Login,
  signal: AbortSignal,
  isNew?: boolean,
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
      done = await keepOnItsWay(cdp, login, origins, () =>
        runSteps(page, { origin, isNew }, login, signal),
      );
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
    const isOpen = end === 'wrong' || end === 'slow' || end === 'asked' || end === 'unclear';
    const needsTab = isOpen ? tabs.length > 0 : tabs.includes('login');
    return needsTab ? 'tab' : end;
  };
  // A new tab would be past every check here, so the page gets none.
  const noteTab = (details: HandlerDetails) => tabs.push(tabTakes(details, login, origins));
  return outOfReach(page, signal, work, { refused: noteTab, last: () => letStored(page) });
}
