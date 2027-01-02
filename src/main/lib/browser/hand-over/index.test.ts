// @vitest-environment happy-dom
import type { NavigationHistory, WebContents, WebFrameMain } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { BrowserPageState } from '../../../../shared/types/browser';
import type { HandOver } from '../../../../shared/types/hand-over';
import { Listeners } from '../../../../shared/utils/listeners';
import { agentLease, BrowserCdp } from '../driver';
import { PageLog } from '../driver/page-log';
import { refusePageCode } from '../logins/page-code';
import { stub } from '../test-stub';
import type { BrowserPage, BrowserSession, CdpParams } from '../types';
import {
  declineTurn,
  finishTurn,
  isOwnersTurn,
  openTurn,
  startTurn,
  takeEnd,
  untilOver,
  watchTurns,
} from '.';

const CARD = '4242 4242 4242 4242';
let pages: BrowserPage[];
let states: Listeners;
let turns: HandOver[];
let stop: () => void;
let start: () => void;
const clearHistory = vi.fn();
const update = vi.fn();
const selectPage = vi.fn();
const logs = new Map<WebContents, PageLog>();
/** What a script in the page is called with. */
const givenTo = z.tuple([z.object({ value: z.array(z.string()).nullable() })]);
/** What the page's debugger answers. */
let send: (method: string, params?: CdpParams) => Promise<object>;

/** A frame that runs scripts in this test's own document. */
const frame = stub<WebFrameMain>({
  // oxlint-disable-next-line no-eval -- what Electron does with the script, in a real frame
  executeJavaScript: async (code) => (0, eval)(code),
});
/** A frame that never says what stands in it. */
const silent = stub<WebFrameMain>({
  executeJavaScript: () => Promise.reject(new Error('gone')),
});
function pageWith(id: string, frames: WebFrameMain[]): BrowserPage {
  const webContents = stub<WebContents>({
    mainFrame: stub<WebFrameMain>({ framesInSubtree: frames }),
    navigationHistory: stub<NavigationHistory>({ clear: clearHistory }),
    isDestroyed: () => false,
    setBackgroundThrottling: () => undefined,
  });
  logs.set(webContents, new PageLog());
  return stub<BrowserPage>({
    id,
    tier: 'hidden',
    webContents,
    cdp: stub<BrowserPage['cdp']>({ navGen: 1 }),
    state: () =>
      stub<BrowserPageState>({ url: 'https://shop.example/pay', controller: { kind: 'human' } }),
    update,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML =
    '<input name="name" value="Sam"><input name="card"><textarea></textarea>';
  send = async () => ({ root: {} });
  vi.spyOn(BrowserCdp, 'for').mockImplementation((wc) =>
    stub<BrowserCdp>({
      log: logs.get(wc),
      frameSessions: new Map(),
      // SAFETY: each test answers what the code asks for.
      send: async <T>(method: string, params?: CdpParams) => (await send(method, params)) as T,
    }),
  );
  pages = [pageWith('p1', [frame])];
  states = new Listeners();
  stop = watchTurns((all) => (turns = all));
  const session = stub<BrowserSession>({
    get pages() {
      return pages;
    },
    onState: (listener) => states.subscribe(() => listener(stub({}))),
    selectPage,
  });
  const info = {
    chatId: 'c1',
    kind: 'payment' as const,
    askedBy: 'Pip',
    host: 'shop.example',
    isLocal: false,
  };
  start = () =>
    startTurn({ info, subChatId: 's1', session, page: pages[0], onEnd: () => undefined });
  start();
});
afterEach(() => {
  pages = [];
  states.forEach((listener) => listener());
  takeEnd('s1');
  stop();
  vi.restoreAllMocks();
});

const field = (selector: string): HTMLInputElement => {
  const found = document.querySelector<HTMLInputElement>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

describe("the owner's turn on a page", () => {
  it('takes the page from the agent until they are done, and tells that agent once', async () => {
    expect(update).toHaveBeenCalledWith({ controller: { kind: 'human' }, caption: null });
    expect(isOwnersTurn('c1')).toBe(true);
    expect(openTurn(turns[0].id)).toBe('c1');
    expect(selectPage).toHaveBeenCalledWith('p1');
    expect(turns[0].isOpened).toBe(true);
    expect(await finishTurn(turns[0].id)).toBe('done');
    expect(isOwnersTurn('c1')).toBe(false);
    expect([takeEnd('s1'), takeEnd('s1')]).toEqual(['done', null]);
  });

  it('goes on while something they typed still stands on the page', async () => {
    const [{ id }] = turns;
    openTurn(id);
    field('[name=card]').value = CARD;
    expect(await finishTurn(id)).toBe('typed');
    expect(isOwnersTurn('c1')).toBe(true);
    field('[name=card]').value = '';
    expect(await finishTurn(id)).toBe('done');
  });

  it('clears what they typed, leaves what the agent filled in, and tells the page', async () => {
    const [{ id }] = turns;
    openTurn(id);
    const heard = vi.fn();
    document.body.addEventListener('input', heard);
    field('[name=card]').value = CARD;
    field('textarea').value = 'P1234567';
    expect(await finishTurn(id, 'clear')).toBe('done');
    expect(['[name=name]', '[name=card]', 'textarea'].map((it) => field(it).value)).toEqual([
      'Sam',
      '',
      '',
    ]);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('tells what they typed from the same text that stood in another field before', async () => {
    const [{ id }] = turns;
    openTurn(id);
    field('[name=card]').value = field('[name=name]').value;
    expect(await finishTurn(id)).toBe('typed');
    expect(await finishTurn(id, 'clear')).toBe('done');
    expect(field('[name=name]').value).toBe('Sam');
    expect(field('[name=card]').value).toBe('');
  });

  it('empties nothing on a page that does not say what stands there, and goes on', async () => {
    const [{ id }] = turns;
    openTurn(id);
    field('[name=card]').value = CARD;
    const read = vi.spyOn(frame, 'executeJavaScript').mockRejectedValueOnce(new Error('busy'));
    expect(await finishTurn(id, 'clear')).toBe('typed');
    expect(field('[name=name]').value).toBe('Sam');
    read.mockRestore();
    expect(await finishTurn(id, 'clear')).toBe('done');
    expect([field('[name=name]').value, field('[name=card]').value]).toEqual(['Sam', '']);
  });

  it('sees and clears what they typed into a part of the page that works as a field', async () => {
    const [{ id }] = turns;
    openTurn(id);
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.innerHTML = `<p>${CARD}</p>`;
    document.body.append(editor);
    expect(await finishTurn(id)).toBe('typed');
    expect(await finishTurn(id, 'clear')).toBe('done');
    expect(document.body.textContent).not.toContain(CARD);
  });

  it('sees and clears what they typed in a part its own scripts cannot look into', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const closed = host.attachShadow({ mode: 'closed' });
    closed.innerHTML = '<input name="card">';
    const input = closed.querySelector('input');
    if (!input) throw new Error('no field');
    const shadow = { backendNodeId: 7, shadowRootType: 'closed' };
    send = async (method, params) => {
      if (method === 'DOM.getDocument')
        return {
          root: { backendNodeId: 1, children: [{ backendNodeId: 2, shadowRoots: [shadow] }] },
        };
      if (method === 'DOM.resolveNode') return { object: { objectId: `${params?.backendNodeId}` } };
      expect(params?.objectId).toBe('7');
      // oxlint-disable-next-line no-eval -- what Chromium does with the function, on that node
      const run = (0, eval)(`(${params?.functionDeclaration})`);
      return {
        result: { value: run.call(closed, givenTo.parse(params?.arguments)[0].value) },
      };
    };
    const [{ id }] = turns;
    openTurn(id);
    input.value = CARD;
    expect(await finishTurn(id)).toBe('typed');
    expect(await finishTurn(id, 'clear')).toBe('done');
    expect(input.value).toBe('');
  });

  it('takes a page for filled when its debugger does not answer', async () => {
    openTurn(turns[0].id);
    send = () => Promise.reject(new Error('gone'));
    expect(await finishTurn(turns[0].id)).toBe('typed');
  });

  it('keeps the page open until it ends, however long they take', () => {
    const { webContents } = pages[0];
    expect(agentLease.isHeld(webContents)).toBe(true);
    vi.useFakeTimers();
    declineTurn('c1');
    vi.runAllTimers();
    vi.useRealTimers();
    expect(agentLease.isHeld(webContents)).toBe(false);
  });

  it('can still be declined when its tab was closed as they went there', () => {
    selectPage.mockImplementationOnce(() => {
      throw new Error('That browser tab is already closed.');
    });
    expect(() => openTurn(turns[0].id)).toThrow('already closed');
    declineTurn('c1');
    expect(isOwnersTurn('c1')).toBe(false);
  });

  it('sees what they typed in a step of the form that no longer shows', async () => {
    const [{ id }] = turns;
    openTurn(id);
    field('[name=card]').value = CARD;
    vi.spyOn(field('[name=card]'), 'getClientRects').mockReturnValue(
      stub<DOMRectList>({ length: 0 }),
    );
    expect(await finishTurn(id)).toBe('typed');
  });

  it('leaves it there when they say so', async () => {
    const [{ id }] = turns;
    openTurn(id);
    field('[name=card]').value = CARD;
    expect(await finishTurn(id, 'show')).toBe('done');
    expect(field('[name=card]').value).toBe(CARD);
  });

  it('sees what stands in a tab the site opened, and takes a frame that says nothing for filled', async () => {
    const [{ id }] = turns;
    openTurn(id);
    pages.push(pageWith('p2', [silent]));
    expect(await finishTurn(id)).toBe('typed');
    expect(await finishTurn(id, 'clear')).toBe('typed');
    expect(await finishTurn(id, 'show')).toBe('done');
  });

  it('takes a frame for filled that said nothing before they began either', async () => {
    await finishTurn(turns[0].id);
    pages = [pageWith('p1', [silent])];
    start();
    openTurn(turns[0].id);
    expect(await finishTurn(turns[0].id)).toBe('typed');
  });

  it('leaves the agent no way back to it: no history, no log, no script in that document', async () => {
    const [{ id }] = turns;
    openTurn(id);
    const log = logs.get(pages[0].webContents);
    log?.push({ kind: 'error', text: `card ${CARD} refused` });
    await finishTurn(id);
    expect(clearHistory).toHaveBeenCalledOnce();
    expect(log?.drainSince(0).entries).toEqual([]);
    expect(refusePageCode(pages[0])).toMatch('no script may run');
  });

  it('ends when they say "Not now", but not once they are on the page', () => {
    openTurn(turns[0].id);
    declineTurn('c1');
    expect(isOwnersTurn('c1')).toBe(true);
  });

  it('ends with the page before they went there, and with the last tab after', () => {
    pages = [pageWith('p2', [frame])];
    states.forEach((listener) => listener());
    expect(isOwnersTurn('c1')).toBe(false);
    expect(takeEnd('s1')).toBe('closed');
    start();
    openTurn(turns[0].id);
    pages = [pageWith('p3', [frame])];
    states.forEach((listener) => listener());
    expect(isOwnersTurn('c1')).toBe(true);
    pages = [];
    states.forEach((listener) => listener());
    expect(isOwnersTurn('c1')).toBe(false);
    expect(takeEnd('s1')).toBe('closed');
  });

  it('keeps an agent waiting only so long', async () => {
    const order: string[] = [];
    await untilOver('c1', 5).then(() => order.push('late'));
    const over = untilOver('c1', 60_000).then(() => order.push('over'));
    declineTurn('c1');
    await over;
    expect(order).toEqual(['late', 'over']);
    expect(takeEnd('s1')).toBe('declined');
  });
});
