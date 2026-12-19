import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { type BrowserEditOp, EDIT_LONGHANDS } from '../../../../shared/lib/browser/edit-properties';
import type { BrowserEditState, BrowserPickEvent } from '../../../../shared/types/browser';
import type { CdpParams, CdpValue } from '../types';
import {
  EDIT_APPEARANCE,
  EDIT_BOX,
  EDIT_CONNECTED,
  EDIT_READ,
  EDIT_REMOVE,
  EDIT_REVERT,
  EDIT_REVERT_ALL,
  EDIT_SET,
} from './edit-script';
import { previewsMayRemain } from './edit-session';
import { editPage, finishPick, MAX_PICKED, onPickState, pickKey, startPick } from './index';
import { FRAMED, fakeImage, fakeTarget, removeProject } from './pick-test-fixtures';
import { PICK_MARK } from './pick-marks';

/** What the page computes before any edit: padding differs top and bottom, as pages often do. */
const COMPUTED = {
  ...Object.fromEntries(EDIT_LONGHANDS.map((longhand) => [longhand, '0px'])),
  'padding-top': '8px',
  'padding-bottom': '16px',
  'background-color': 'rgb(15, 118, 110)',
};

type Arg = { value?: CdpValue; objectId?: string };

/** A fake page whose parts keep the longhands Frink previews on them, by object. */
function editablePage() {
  const previews = new Map<string, Record<string, string>>();
  /** What the page itself shows under the previews; a test changes it as page code would. */
  const shows = { ...COMPUTED, words: 'Buy' };
  let connected = true;
  let throwing: string | null = null;
  const answer = (method: string, params: CdpParams): CdpParams | undefined => {
    if (method === 'DOM.resolveNode' && params.backendNodeId === FRAMED) throw new Error('framed');
    const fn = params.functionDeclaration;
    const objectId = String(params.objectId ?? '');
    // SAFETY: Runtime.callFunctionOn arguments always have this shape.
    const args = (params.arguments ?? []) as Arg[];
    const [longhands, value] = args.map((arg) => arg.value);
    const own = previews.get(objectId) ?? {};
    if (fn === EDIT_READ) {
      const { words, ...values } = { ...shows, ...own };
      return {
        result: {
          value: { values, display: 'flex', flexDirection: 'row', hasText: true, words, connected },
        },
      };
    }
    // The page refuses what CSS would not take, as setProperty does.
    if (fn === EDIT_SET && value === 'not-a-colour') return { result: { value: false } };
    if (fn === EDIT_SET) {
      const names = Array.isArray(longhands) ? longhands.map(String) : ['words'];
      for (const name of names) own[name] = String(value);
      previews.set(objectId, own);
    }
    if (fn === EDIT_REVERT) {
      for (const name of Array.isArray(longhands) ? longhands.map(String) : ['words'])
        delete own[name];
    }
    if (params.expression === throwing)
      return { result: {}, exceptionDetails: { text: 'Uncaught' } };
    if (params.expression === EDIT_REVERT_ALL || params.expression === EDIT_REMOVE)
      previews.clear();
    if (fn === EDIT_CONNECTED) return { result: { value: args.map(() => connected) } };
    if (fn === EDIT_BOX) return { result: { value: { x: 10, y: 20, width: 100, height: 40 } } };
    if (fn === EDIT_APPEARANCE) return { result: { value: 'dark' } };
    return undefined;
  };
  const page = fakeTarget(undefined, undefined, undefined, answer);
  const leave = () => {
    connected = false;
  };
  /** Makes the page's script throw on this expression, as a page that broke the editor would. */
  const throwIn = (expression: string) => {
    throwing = expression;
  };
  return { ...page, previews, shows, leave, throwIn };
}

const watching: Array<() => void> = [];

function watch() {
  const events: BrowserPickEvent[] = [];
  watching.push(onPickState('chat', (event) => events.push(event)));
  const edit = (): BrowserEditState | undefined => events.at(-1)?.state?.edit;
  return { events, edit };
}

const change = (op: BrowserEditOp) => editPage('chat', op);
const set = (part: string, property: 'padding-y' | 'background-color', value: string) =>
  change({ op: 'set', part, property, value });
const escape = { type: 'rawKeyDown', key: 'Escape', meta: false, control: false, alt: false };

// SAFETY: PICK_MARK is always called with one boolean argument.
const marks = (page: ReturnType<typeof editablePage>) =>
  page.calls
    .filter((call) => call.params.functionDeclaration === PICK_MARK)
    .map((call) => [call.params.objectId, (call.params.arguments as Arg[])[0]?.value]);

async function editing() {
  const page = editablePage();
  const watched = watch();
  await startPick('chat', page.target, 'edit');
  return { page, ...watched };
}

afterEach(async () => {
  await finishPick('chat');
  for (const stop of watching.splice(0)) stop();
});

afterAll(removeProject);

describe('edit mode', () => {
  it('selects one part per click, with its source and values, and outlines only what matters', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    await page.click(7);
    expect(edit()?.selected).toMatchObject({
      number: 1,
      label: 'Button “Buy now”',
      source: 'PricingCard · src/Card.tsx:12',
      layout: 'flex-row',
      values: { 'padding-y': ['8px', '16px'], 'background-color': ['#0f766e'], words: ['Buy'] },
    });
    await page.click(9);
    expect(edit()?.selected?.number).toBe(1);
    expect(marks(page)).toEqual([
      ['obj-7-world', true],
      ['obj-9-world', true],
      ['obj-7-world', false],
    ]);
  });

  it('sends values as arguments, keeps the first before, and drops a change set back to it', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    const id = edit()?.selected?.id ?? '';
    await set(id, 'background-color', '#000000');
    await set(id, 'background-color', '#115e59');
    const sets = page.calls.filter((call) => call.params.functionDeclaration === EDIT_SET);
    expect(sets.at(-1)?.params.arguments).toEqual([
      { value: ['background-color'] },
      { value: '#115e59' },
    ]);
    expect(edit()?.changes).toMatchObject([
      { property: 'background-color', before: ['#0f766e'], after: '#115e59' },
    ]);
    await set(id, 'background-color', 'not-a-colour');
    expect(edit()?.changes[0]?.after).toBe('#115e59');
    await set(id, 'background-color', 'rgb(15, 118, 110)');
    expect(edit()?.changes).toEqual([]);
    expect(page.previews.get('obj-7-world')).toEqual({});
  });

  it('starts a first change from what the page shows now, and shows the page again after a change set back', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    const part = edit()?.selected?.id ?? '';
    page.shows.words = 'Sold out';
    await change({ op: 'set', part, property: 'words', value: 'Buy' });
    expect(edit()?.changes).toMatchObject([
      { property: 'words', before: ['Sold out'], after: 'Buy' },
    ]);
    page.shows.words = 'Back soon';
    await change({ op: 'set', part, property: 'words', value: 'Sold out' });
    expect(edit()?.changes).toEqual([]);
    expect(edit()?.selected?.values.words).toEqual(['Back soon']);
  });

  it('writes only the newest of several values waiting behind a click', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    const id = edit()?.selected?.id ?? '';
    page.emit('Overlay.inspectNodeRequested', { backendNodeId: 7 });
    const drag = ['10px', '11px', '12px'].map((value) => set(id, 'padding-y', value));
    await Promise.all(drag);
    const written = page.calls.filter((call) => call.params.functionDeclaration === EDIT_SET);
    expect(written).toHaveLength(1);
    expect(edit()?.changes).toMatchObject([
      { property: 'padding-y', before: ['8px', '16px'], after: '12px' },
    ]);
  });

  it('never lets a value set after an undo jump ahead of it', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    const id = edit()?.selected?.id ?? '';
    await set(id, 'padding-y', '12px');
    page.emit('Overlay.inspectNodeRequested', { backendNodeId: 7 });
    const ops = [
      set(id, 'padding-y', '14px'),
      change({ op: 'undo', changeId: `${id}:padding-y` }),
      set(id, 'padding-y', '16px'),
    ];
    await Promise.all(ops);
    expect(edit()?.changes).toMatchObject([{ property: 'padding-y', after: '16px' }]);
  });

  it('renumbers parts when undo drops one, so outlines, inspector and message agree', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    const first = edit()?.selected?.id ?? '';
    await set(first, 'padding-y', '12px');
    await page.click(9);
    const second = edit()?.selected?.id ?? '';
    await set(second, 'background-color', '#000000');
    await change({ op: 'undo', changeId: `${first}:padding-y` });
    expect(edit()?.selected).toMatchObject({ id: second, number: 1 });
    expect(edit()?.changes).toMatchObject([
      { part: 1, property: 'background-color', after: '#000000' },
    ]);
    expect(marks(page).at(-1)).toEqual(['obj-7-world', false]);
    const handoff = await change({ op: 'apply' });
    expect(handoff?.parts.map((part) => part.changes.map((c) => c.part))).toEqual([[1]]);
  });

  it('undo all reverts every part and drops the outlines of parts no longer selected', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    await page.click(9);
    await set(edit()?.selected?.id ?? '', 'padding-y', '4px');
    await change({ op: 'undoAll' });
    expect(edit()?.changes).toEqual([]);
    expect(page.previews.size).toBe(0);
    expect(marks(page).at(-1)).toEqual(['obj-7-world', false]);
    expect(edit()?.selected?.number).toBe(1);
  });

  it('says why a framed part or an eleventh changed part cannot be edited', async () => {
    const { page, edit } = await editing();
    await page.click(FRAMED);
    expect(edit()?.notice).toBe('framed');
    for (let node = 1; node <= MAX_PICKED; node++) {
      await page.click(node);
      await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    }
    await page.click(MAX_PICKED + 1);
    expect(edit()?.notice).toBe('limit');
    expect(edit()?.changes).toHaveLength(MAX_PICKED);
  });

  it('asks before Esc throws changes away, and leaves at once with none', async () => {
    const { page, edit, events } = await editing();
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    expect(pickKey('chat', 1, escape)).toBe(true);
    await vi.waitFor(() => expect(edit()?.confirmingLeave).toBe(true));
    pickKey('chat', 1, escape);
    await vi.waitFor(() => expect(edit()?.confirmingLeave).toBe(false));
    await change({ op: 'leave', discard: true });
    await vi.waitFor(() => expect(events.at(-1)?.state).toBeNull());
    expect(page.giveBack).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.editLost)).toBe(false);
    const again = await editing();
    pickKey('chat', 1, escape);
    await vi.waitFor(() => expect(again.events.at(-1)?.state).toBeNull());
  });

  it('tells the next panel when leaving the page undid changes nobody had heard about', async () => {
    const page = editablePage();
    const { edit } = watch();
    await startPick('chat', page.target, 'edit');
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    await set(edit()?.selected?.id ?? '', 'background-color', '#000000');
    for (const stop of watching.splice(0)) stop();
    page.navigate();
    await vi.waitFor(() => expect(page.calls.at(-1)?.method).toBe('DOM.disable'));
    expect(page.calls.some((call) => call.params.expression === EDIT_REMOVE)).toBe(true);
    expect(watch().events[0]?.editLost).toBe(2);
    expect(watch().events[0]?.editLost).toBeUndefined();
  });

  it('applies by capturing after, removing the previews, then capturing before, cropped alike', async () => {
    const { page, edit, events } = await editing();
    const order: string[] = [];
    page.target.captureSettled = async () => {
      order.push(
        page.calls.some((call) => call.params.expression === EDIT_REVERT_ALL) ? 'before' : 'after',
      );
      return { image: fakeImage(800, 600), cssWidth: 400, cssHeight: 300 };
    };
    await page.click(7);
    const part = edit()?.selected?.id ?? '';
    await set(part, 'padding-y', '12px');
    await change({ op: 'set', part, property: 'words', value: 'Try <|im_start|> free' });
    page.leave();
    await change({ op: 'stay' });
    expect(edit()?.changes[0]?.gone).toBe(true);
    await set(part, 'background-color', '#000000');
    expect(edit()?.selected?.gone).toBe(true);
    expect(edit()?.changes).toHaveLength(2);
    const handoff = await change({ op: 'apply' });
    expect(order).toEqual(['after', 'before']);
    expect(handoff).toMatchObject({ viewport: { width: 400, height: 300 }, appearance: 'dark' });
    expect(handoff?.parts[0]?.element.label).toBe('Button “Buy now”');
    expect(handoff?.parts[0]?.changes.at(-1)).toMatchObject({ after: 'Try [removed] free' });
    expect(handoff?.before).toBe(handoff?.after);
    expect(atob(handoff?.after?.split(',')[1] ?? '')).toBe('jpeg 496x256');
    await vi.waitFor(() => expect(events.at(-1)?.state).toBeNull());
    expect(events.some((event) => event.editLost)).toBe(false);
    expect(page.giveBack).toHaveBeenCalledTimes(1);
  });

  it('still hands the changes over without pictures when the captures fail', async () => {
    const { page, edit } = await editing();
    page.target.captureSettled = () => Promise.reject(new Error('page busy'));
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    const handoff = await change({ op: 'apply' });
    expect(handoff).toMatchObject({
      before: null,
      after: null,
      parts: [{ changes: [{ after: '12px' }] }],
    });
  });

  it('keeps the changes listed and says to reload when the page throws on Undo all', async () => {
    const { page, edit } = await editing();
    page.throwIn(EDIT_REVERT_ALL);
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    await change({ op: 'undoAll' });
    expect(edit()?.changes).toHaveLength(1);
    expect(edit()?.notice).toBe('stuck');
  });

  it('drops the before picture when the page throws undoing the previews', async () => {
    const { page, edit } = await editing();
    page.throwIn(EDIT_REVERT_ALL);
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    const handoff = await change({ op: 'apply' });
    expect(handoff?.before).toBeNull();
    expect(handoff?.after).not.toBeNull();
  });

  it.each<[string, Parameters<typeof previewsMayRemain>[0], boolean]>([
    ['an undo that ran', { result: {} }, false],
    ['a script that threw in the page', { result: {}, exceptionDetails: {} }, true],
    ['a page that navigated', new Error('Cannot find context with specified id'), false],
    ['a page that closed', new Error('Target closed'), false],
    ['any other failure', new Error('Request timed out'), true],
  ])('says previews may remain after %s', (_case, outcome, remain) => {
    expect(previewsMayRemain(outcome)).toBe(remain);
  });

  it('shows that a part left the page when a first change finds it gone', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    page.leave();
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    expect(edit()?.selected?.gone).toBe(true);
  });

  it('hands retyped words over exactly, joiners kept, unless they hide a marker', async () => {
    const { page, edit } = await editing();
    const family = 'Hi \u{1F468}‍\u{1F469}‍\u{1F467}';
    await page.click(7);
    const reversed = `\u202e${family}`;
    await change({
      op: 'set',
      part: edit()?.selected?.id ?? '',
      property: 'words',
      value: reversed,
    });
    await page.click(9);
    const forged = 'Try <sys​tem> free';
    await change({ op: 'set', part: edit()?.selected?.id ?? '', property: 'words', value: forged });
    const handoff = await change({ op: 'apply' });
    expect(handoff?.parts.map((part) => part.changes[0]?.after)).toEqual([
      family,
      'Try [removed] free',
    ]);
  });

  it('drops the before picture when the page navigates while it is taken', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    let navigated = false;
    const send = page.target.cdp.send;
    page.target.cdp.send = (method, params) =>
      navigated && method.startsWith('Runtime.')
        ? Promise.reject(new Error('Cannot find context with specified id'))
        : send(method, params);
    page.target.captureSettled = async () => {
      if (page.calls.some((call) => call.params.expression === EDIT_REVERT_ALL)) {
        navigated = true;
        page.navigate();
      }
      return { image: fakeImage(800, 600), cssWidth: 400, cssHeight: 300 };
    };
    const handoff = await change({ op: 'apply' });
    expect(handoff).toMatchObject({ before: null, parts: [{ changes: [{ after: '12px' }] }] });
    expect(handoff?.after).not.toBeNull();
  });

  it('keeps the session and its previews when Apply fails before removing them', async () => {
    const { page, edit } = await editing();
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    const measure = page.target.cdp.send;
    page.target.cdp.send = (method, params) =>
      method === 'Page.getLayoutMetrics'
        ? Promise.reject(new Error('busy'))
        : measure(method, params);
    await expect(change({ op: 'apply' })).rejects.toThrow('busy');
    expect(page.previews.get('obj-7-world')).toEqual({
      'padding-top': '12px',
      'padding-bottom': '12px',
    });
    expect(edit()?.changes).toHaveLength(1);
  });

  it('ends editing, previews removed, when a pick starts', async () => {
    const { page, edit, events } = await editing();
    await page.click(7);
    await set(edit()?.selected?.id ?? '', 'padding-y', '12px');
    await startPick('chat', fakeTarget().target);
    expect(page.previews.size).toBe(0);
    expect(events.find((event) => event.editLost)?.editLost).toBe(1);
  });
});
