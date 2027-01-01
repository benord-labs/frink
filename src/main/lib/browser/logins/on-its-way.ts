import type { HandlerDetails } from 'electron';
import type { BrowserCdp } from '../driver';
import { isTelling, spellings } from './scrub';
import { escapeRegExp } from '../../../../shared/utils/escape-regexp';
import type { Login } from './store';

type PausedRequest = {
  requestId: string;
  request: {
    url: string;
    hasPostData?: boolean;
    postDataEntries?: Array<{ bytes?: string }>;
  };
};

const PAGES = [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }];

/** Whether `to` is the place the owner was shown, or that site under another name of its own, as
 * www.shop.example is to shop.example. */
export function isSamePlace(shown: string, to: string): boolean {
  const [a, b] = [shown, to].map((one) => URL.parse(one));
  if (!a || !b || a.protocol !== b.protocol || a.port !== b.port) return false;
  const [one, other] = [a, b].map(({ hostname }) => hostname.replace(/^www\./, ''));
  const isUnder = (sub: string, site: string) => site.includes('.') && sub.endsWith(`.${site}`);
  return one === other || isUnder(one, other) || isUnder(other, one);
}

/** The letter sets a page may send its form in, besides UTF-8. */
const OLD_LETTERS = [
  ...['1250', '1251', '1252', '1253', '1254', '1255', '1256', '1257', '1258', '874'].map(
    (page) => `windows-${page}`,
  ),
  ...['2', '3', '4', '5', '6', '7', '8', '10', '13', '14', '15', '16'].map(
    (part) => `iso-8859-${part}`,
  ),
  ...['macintosh', 'x-mac-cyrillic', 'koi8-r', 'koi8-u', 'ibm866', 'gb18030', 'big5'],
  ...['euc-jp', 'iso-2022-jp', 'shift_jis', 'euc-kr'],
];

/** Whether a form of a page in an older letter set says `password`. Such a page writes "é" as %E9,
 * and a letter it does not have as a number. */
function isInOldLetters(sent: string, password: string): boolean {
  // One character for each byte, both for what came as bytes and for what was written as %E9.
  const plain = (text: string) =>
    text.replace(/%([0-9a-f]{2})/gi, (_all, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  const ways = [sent, plain(sent), plain(sent.replaceAll('+', ' '))];
  const bytes = ways.map((one) => Buffer.from(one, 'latin1'));
  const numbered = (text: string) =>
    text.replace(/&#(\d{1,7});/g, (all, code) =>
      Number(code) <= 0x10_ffff ? String.fromCodePoint(Number(code)) : all,
    );
  return OLD_LETTERS.some((letters) => {
    const reader = new TextDecoder(letters);
    return bytes.some((one) => numbered(reader.decode(one)).includes(password));
  });
}

function holder({ username, password }: Login): (request: PausedRequest['request']) => boolean {
  const forms = spellings(username, password).map(escapeRegExp).join('|');
  // A plain word can be part of any long value, so it counts on its own only.
  const words = new RegExp(
    isTelling(password) ? forms : `(?<![a-z0-9])(?:${forms})(?![a-z0-9])`,
    'i',
  );
  // Other passwords are written the same in every letter set.
  const hasOwnLetters = /[^\0-\x7f]/.test(password);
  const isSaidIn = (sent: Buffer) =>
    words.test(sent.toString()) ||
    (hasOwnLetters && isInOldLetters(sent.toString('latin1'), password));
  return ({ url, hasPostData, postDataEntries = [] }) => {
    if (isSaidIn(Buffer.from(url))) return true;
    if (!hasPostData) return false;
    const parts = postDataEntries.map(({ bytes }) => bytes);
    // What can't be read may be the login.
    if (parts.length === 0 || parts.includes(undefined)) return true;
    return isSaidIn(Buffer.concat(parts.map((part) => Buffer.from(part ?? '', 'base64'))));
  };
}

/** Whether a new window or tab the page wanted would have taken the login, and where to. */
export function tabTakes(
  { url, postBody }: Pick<HandlerDetails, 'url' | 'postBody'>,
  login: Login,
  places: string[],
): 'nothing' | 'login' | 'login elsewhere' {
  const postDataEntries = postBody?.data.map((part) => ({
    bytes: 'bytes' in part ? part.bytes.toString('base64') : undefined,
  }));
  if (!holder(login)({ url, hasPostData: Boolean(postBody), postDataEntries })) return 'nothing';
  return places.some((place) => isSamePlace(place, url)) ? 'login' : 'login elsewhere';
}

/** Runs `work`, and meanwhile stops any page that would take the login to another place than the
 * ones its owner was shown: a form changed at the last moment, or a site that sends it on. */
export async function keepOnItsWay<T>(
  cdp: BrowserCdp,
  login: Login,
  places: string[],
  work: () => Promise<T>,
): Promise<{ value: T; isStopped: boolean }> {
  const holds = holder(login);
  let isStopped = false;
  let isOver = false;
  const watched = new Set<string | undefined>();
  const watch = async (sessionId?: string): Promise<void> => {
    if (isOver) return;
    watched.add(sessionId);
    await cdp.sendUnchecked('Fetch.enable', { patterns: PAGES }, sessionId);
  };
  // A form can also send into a frame. One of another site has requests of its own.
  const watchFrame = (sessionId: string) => watch(sessionId).catch(() => undefined);
  const off = cdp.on((method, params, sessionId) => {
    if (method === 'Target.attachedToTarget') void watchFrame(String(params.sessionId));
    if (method !== 'Fetch.requestPaused') return;
    // SAFETY: the protocol's own shape of this event.
    const { requestId, request } = params as PausedRequest;
    const isAstray = !places.some((place) => isSamePlace(place, request.url)) && holds(request);
    isStopped ||= isAstray;
    const answer = isAstray
      ? cdp.sendUnchecked('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, sessionId)
      : cdp.sendUnchecked('Fetch.continueRequest', { requestId }, sessionId);
    // The page went away with its request.
    answer.catch(() => undefined);
  });
  let value: T;
  try {
    await Promise.all([watch(), ...[...cdp.frameSessions.values()].map(watchFrame)]);
    value = await work();
  } finally {
    // A frame that comes now would be held with nobody left to let it go.
    isOver = true;
    const ending = [...watched].map((one) => cdp.sendUnchecked('Fetch.disable', {}, one));
    await Promise.allSettled(ending);
    off();
  }
  // Read last: one can be stopped up to here.
  return { value, isStopped };
}
