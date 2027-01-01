import { describe, expect, it, vi } from 'vitest';
import type { Written } from '../../../../../shared/lib/browser/written';
import type { BrowserActInput } from '../../../mcp/browser-tools/schemas';
import type { CdpParams, CdpValue } from '../../types';
import { BrowserCdp } from '../cdp-session';
import { type FakeWire, replayWire } from '../fixtures';
import { runActionOn } from '../run-action';
import type { MaySend } from '.';

type Box = {
  id: number;
  parent?: number;
  role: string;
  name?: string;
  value?: string;
  /** What Chromium says of a box one can write in. */
  editable?: 'plaintext' | 'richtext';
  multiline?: boolean;
  focused?: boolean;
  url?: string;
  /** What its page calls it, which gives a password away also while it is shown. */
  htmlName?: string;
};

const ax = (value: CdpValue) => ({ value });

const domOf = (boxes: Box[]) => {
  const named = boxes.filter(({ htmlName }) => htmlName);
  const nodes = {
    parentIndex: named.map(() => -1),
    nodeType: named.map(() => 1),
    backendNodeId: named.map(({ id }) => id),
    attributes: named.map((_, i) => [0, i + 1]),
  };
  const strings = ['name', ...named.map(({ htmlName = '' }) => htmlName)];
  return { documents: [{ nodes, layout: { nodeIndex: [], styles: [] } }], strings };
};

/** A page made of these boxes, which counts the presses it gets. */
function pageOf(boxes: Box[], under?: number, onAim = () => {}) {
  const root: Box = { id: 1, role: 'RootWebArea', name: 'Mail' };
  const nodes = () =>
    [root, ...boxes].map((box) => ({
      nodeId: String(box.id),
      backendDOMNodeId: box.id,
      ...(box.id !== 1 && { parentId: String(box.parent ?? 1) }),
      role: ax(box.role),
      name: ax(box.name ?? ''),
      ...(box.value !== undefined && { value: ax(box.value) }),
      properties: (['editable', 'multiline', 'focused', 'url'] as const).flatMap((name) =>
        box[name] === undefined ? [] : [{ name, value: ax(box[name] ?? null) }],
      ),
    }));
  const replies = new Map<string, CdpParams>([
    ['Page.getFrameTree', { frameTree: { frame: { id: 'main' } } }],
    ['DOMSnapshot.captureSnapshot', domOf(boxes)],
    ['DOM.getContentQuads', { quads: [[10, 10, 30, 10, 30, 30, 10, 30]] }],
    ['DOM.resolveNode', { object: { objectId: 'node' } }],
    ['Runtime.callFunctionOn', { result: { value: 'ok' } }],
    ['DOM.describeNode', { node: { backendNodeId: under ?? 0 } }],
  ]);
  const fake: FakeWire = replayWire([], async (method, params) => {
    if (method === 'Accessibility.getFullAXTree') return { nodes: nodes() };
    if (method === 'DOM.getContentQuads') onAim();
    if (method !== 'Runtime.evaluate') return replies.get(method) ?? {};
    return String(params.expression).includes('elementFromPoint')
      ? { result: under ? { objectId: 'under' } : {} }
      : { result: { value: 1 } };
  });
  const cdp = new BrowserCdp(fake.wire);
  const refOf = (id: number) => {
    const box = boxes.find((each) => each.id === id);
    return cdp.refs.assign({ backendNodeId: id, role: box?.role ?? '', name: box?.name ?? '' });
  };
  const inputs = () =>
    fake.sent.filter(({ method }) => /^Input\.dispatch(Mouse|Key)Event$/.test(method)).length;
  /** Runs a step while nobody has said yes; gives what was held, or null. */
  const step = async (
    input: BrowserActInput,
    maySend: MaySend = () => false,
  ): Promise<Written | null> => {
    const before = inputs();
    const { held } = await runActionOn(cdp, 'p1', input, { maySend });
    expect(inputs() > before, 'the page got the press').toBe(!held);
    return held ?? null;
  };
  return { cdp, refOf, step };
}

const WORDS = 'Hello,\n\nCould you move my appointment to Friday?';
const COMPOSE: Box[] = [
  { id: 2, role: 'dialog', name: 'New message' },
  { id: 3, parent: 2, role: 'StaticText', name: 'desk@example.com' },
  { id: 4, parent: 2, role: 'textbox', name: 'Subject', value: 'Friday', editable: 'plaintext' },
  {
    id: 5,
    parent: 2,
    role: 'textbox',
    name: 'Message Body',
    value: WORDS,
    editable: 'richtext',
    multiline: true,
  },
  { id: 6, parent: 2, role: 'button', name: 'Send' },
  { id: 7, role: 'searchbox', name: 'Search mail', editable: 'plaintext' },
  { id: 8, role: 'button', name: 'Main menu' },
];
const chat = (value: string, name = 'Message'): Box[] => [
  { id: 2, role: 'textbox', name, value, editable: 'plaintext', focused: true },
  { id: 3, role: 'button', name: 'Go' },
];

describe('a step that would send a message', () => {
  it('is held with the whole text, who it is for and the button, however Send is reached', async () => {
    const page = pageOf(COMPOSE, 6);
    const shown = {
      url: 'http://127.0.0.1:1/',
      title: 'Mail',
      button: 'Send',
      fields: [
        { name: 'Subject', value: 'Friday' },
        { name: '', value: 'desk@example.com' },
      ],
      messages: [{ name: 'Message Body', value: WORDS }],
      isUnsure: false,
    };
    expect(await page.step({ action: 'click', x: 20, y: 20 })).toEqual(shown);
    expect(await page.step({ action: 'click', ref: page.refOf(6) })).toEqual(shown);
  });

  it('never shows a password that is on the same page', async () => {
    const login: Box = { id: 9, role: 'textbox', name: 'Password', value: 'one two three four' };
    const page = pageOf([...COMPOSE, { ...login, editable: 'plaintext', htmlName: 'password' }], 6);
    const held = await page.step({ action: 'click', x: 20, y: 20 });
    expect(held?.messages).toHaveLength(1);
    expect(JSON.stringify(held)).not.toContain('one two three four');
  });

  it('never takes a password in the same form for who it is for', async () => {
    const login: Box = { id: 9, parent: 2, role: 'textbox', value: 'Strong@pass.word' };
    const page = pageOf([...COMPOSE, { ...login, editable: 'plaintext', htmlName: 'password' }], 6);
    const held = await page.step({ action: 'click', x: 20, y: 20 });
    expect(held?.fields).toContainEqual({ name: '', value: 'desk@example.com' });
    expect(JSON.stringify(held)).not.toContain('Strong@pass.word');
  });

  it('keeps the rest of the address only where no email address says who it is for', async () => {
    const enter: BrowserActInput = { action: 'press', key: 'Enter' };
    const at = async (page: ReturnType<typeof pageOf>, input: BrowserActInput) => {
      vi.spyOn(page.cdp, 'url', 'get').mockReturnValue('http://127.0.0.1:1/inbox?with=ada#now');
      return page.step(input);
    };
    expect(await at(pageOf(chat('is this one still for sale')), enter)).toMatchObject({
      url: 'http://127.0.0.1:1/inbox',
      thread: '?with=ada#now',
    });
    const mail = await at(pageOf(COMPOSE, 6), { action: 'click', x: 20, y: 20 });
    expect(mail?.thread).toBeUndefined();
  });

  it('is held again when the owner changes the text while the button is being found', async () => {
    const boxes = COMPOSE.map((box) => ({ ...box }));
    const asked: [string, boolean][] = [];
    const page = pageOf(boxes, undefined, () => {
      boxes[3].value = 'Saturday?';
    });
    const held = await page.step({ action: 'click', ref: page.refOf(6) }, (words, isLook) => {
      asked.push([words.messages[0].value, Boolean(isLook)]);
      return words.messages[0].value === WORDS;
    });
    expect(held?.messages[0].value).toBe('Saturday?');
    expect(asked).toEqual([
      [WORDS, true],
      ['Saturday?', false],
    ]);
  });

  it('goes once these words were approved', async () => {
    const page = pageOf(COMPOSE);
    expect(await page.step({ action: 'click', ref: page.refOf(6) }, () => true)).toBeNull();
  });

  it.each<[string, BrowserActInput]>([
    ['Enter', { action: 'press', key: 'Enter' }],
    ['Cmd+Enter', { action: 'press', key: 'Enter', modifiers: ['Meta'] }],
  ])('is held for %s in a chat box', async (_key, input) => {
    expect(await pageOf(chat('is this one still for sale')).step(input)).toMatchObject({
      messages: [{ name: 'Message', value: 'is this one still for sale' }],
    });
  });

  it.each(['Message', 'Nachricht', ''])(
    'is left to the agent when it is a short line in "%s"',
    async (name) => {
      const enter: BrowserActInput = { action: 'press', key: 'Enter' };
      const page = pageOf(chat('Yes', name));
      const held = { messages: [{ name, value: 'Yes' }], isUnsure: true };
      expect(await page.step(enter)).toMatchObject(held);
      expect(await page.step({ ...enter, sends: true })).toMatchObject(held);
      expect(await page.step({ action: 'click', ref: page.refOf(3) })).toMatchObject(held);
      expect(await page.step({ ...enter, sends: false })).toBeNull();
    },
  );

  it('is left to the agent in a line that also offers names to pick', async () => {
    const box: Box = { ...chat('I will come on Friday then')[0], role: 'combobox' };
    const page = pageOf([box]);
    expect(await page.step({ action: 'press', key: 'Enter' })).toMatchObject({ isUnsure: true });
  });

  it('is held in a long box or a line of a few words, whatever the agent says it is', async () => {
    const line = pageOf(chat('is this one still for sale'));
    const denied = { action: 'press', key: 'Enter', sends: false } as const;
    expect(await line.step(denied)).toMatchObject({ isUnsure: false });
    const mail = pageOf(COMPOSE);
    expect(await mail.step({ action: 'click', ref: mail.refOf(6), sends: false })).not.toBeNull();
  });

  it('is held in a chat line although a longer box elsewhere is filled too', async () => {
    const [line, go] = chat('I will come on Friday');
    const page = pageOf([
      { id: 8, role: 'form' },
      {
        id: 9,
        parent: 8,
        role: 'textbox',
        value: 'About me',
        editable: 'plaintext',
        multiline: true,
      },
      { id: 10, role: 'form' },
      { ...line, parent: 10, multiline: false },
      { ...go, parent: 10 },
    ]);
    expect(await page.step({ action: 'click', ref: page.refOf(3), sends: false })).toMatchObject({
      messages: [{ value: 'I will come on Friday' }],
      isUnsure: false,
    });
  });

  it('is held for Shift+Enter in a one-line box, which sends its form all the same', async () => {
    const press: BrowserActInput = { action: 'press', key: 'Enter', modifiers: ['Shift'] };
    expect(await pageOf(chat('is this one still for sale')).step(press)).not.toBeNull();
  });

  it.each([
    ['你好请问这个还在吗我想买', false],
    ['明日の午後三時に伺います', false],
    ['พรุ่งนี้เจอกันกี่โมงครับ', false],
    ['好的谢谢', true],
    ['東京都渋谷区', true],
    ['https://shop.example/a-b-c-d-e', true],
  ])('counts the words of a language without spaces: %s', async (text, isUnsure) => {
    const step = { action: 'press', key: 'Enter', sends: undefined } as const;
    expect(await pageOf(chat(text)).step(step)).toMatchObject({ isUnsure });
  });

  it('is held when nothing can be told about the place it presses', async () => {
    expect(await pageOf(COMPOSE).step({ action: 'click', x: 900, y: 900 })).not.toBeNull();
  });
});

describe('an ordinary step beside a draft', () => {
  it.each<[string, number]>([
    ['into the text', 5],
    ['into the search box', 7],
    ['on the menu', 8],
  ])('clicks %s', async (_where, id) => {
    const page = pageOf(COMPOSE);
    expect(await page.step({ action: 'click', ref: page.refOf(id) })).toBeNull();
  });

  it.each<[string, BrowserActInput]>([
    ['Tab', { action: 'press', key: 'Tab' }],
    ['a letter', { action: 'press', key: 'k' }],
    ['a new line', { action: 'press', key: 'Enter', modifiers: ['Shift'] }],
    ['select all', { action: 'press', key: 'a', modifiers: ['Meta'] }],
  ])('presses %s', async (_key, input) => {
    const box: Box = { ...chat('is this one still for sale')[0], multiline: true };
    expect(await pageOf([box]).step(input)).toBeNull();
  });

  it('answers a dialog, while the page can be asked nothing', async () => {
    const page = pageOf(COMPOSE);
    const send = vi.spyOn(page.cdp, 'send');
    const maySend = vi.fn<MaySend>(() => false);
    await runActionOn(page.cdp, 'p1', { action: 'dialog', accept: true }, { maySend });
    const asked = send.mock.calls.map(([, params]) => String(params?.expression));
    expect(asked).not.toContainEqual(expect.stringContaining('disarm'));
    expect(maySend).not.toHaveBeenCalled();
  });

  it('searches', async () => {
    const search: Box = { ...chat('used phone in good order')[0], role: 'searchbox' };
    expect(await pageOf([search]).step({ action: 'press', key: 'Enter' })).toBeNull();
  });

  it("follows a link past a site's own opening line, and holds the button beside it", async () => {
    const page = pageOf([
      ...chat('Hello, is this item still available?'),
      { id: 4, role: 'link', name: 'Next', url: 'http://127.0.0.1:1/next' },
    ]);
    expect(await page.step({ action: 'click', ref: page.refOf(4) })).toBeNull();
    expect(await page.step({ action: 'click', ref: page.refOf(3) })).not.toBeNull();
  });
});
