import type { WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserCdp } from '../driver';
import { stub } from '../test-stub';
import type { CdpParams } from '../types';
import { takePicture } from './pictures';
import { forgetScrubForTests, hideFromAgents } from './scrub';

const PASSWORD = 'hunter-22';
const PAGE = stub<WebContents>({});

type Node = {
  name?: string;
  parent?: number;
  words?: string;
  isChosen?: boolean;
  isHidden?: boolean;
  drawn?: string;
  value?: string;
  dots?: string;
  attributes?: string[];
};

/** A page as Chromium lists it: texts apart, and named by their place. */
function snapshotOf(nodes: Node[]) {
  const strings: string[] = [];
  const at = (text: string) => strings.push(text) - 1;
  const fields = nodes.flatMap(({ value }, index) => (value ? [{ index, value: at(value) }] : []));
  const shown = nodes.flatMap(({ isHidden }, index) => (isHidden ? [] : [index]));
  return {
    documents: [
      {
        nodes: {
          attributes: nodes.map(({ attributes = [] }) => attributes.map(at)),
          inputValue: { index: fields.map((f) => f.index), value: fields.map((f) => f.value) },
          textValue: { index: [], value: [] },
          nodeName: nodes.map(({ name = 'P' }) => at(name)),
          nodeValue: nodes.map(({ words }) => (words ? at(words) : -1)),
          parentIndex: nodes.map(({ parent = -1 }) => parent),
          optionSelected: { index: nodes.flatMap((node, at) => (node.isChosen ? [at] : [])) },
        },
        layout: {
          nodeIndex: shown,
          styles: shown.map((index) => [at(nodes[index].dots ?? 'none')]),
          text: shown.map((index) => (nodes[index].drawn ? at(nodes[index].drawn) : -1)),
        },
      },
    ],
    strings,
  };
}

/** A list as Chromium gives it: its words are never drawn text, and only an open one draws its choices. */
const choice = (words: string, more: Partial<Node> = {}): Node[] => [
  { name: 'SELECT' },
  { name: 'OPTION', parent: 0, isHidden: true, ...more },
  { name: '#text', parent: 1, isHidden: true, words },
];

/** What the page shows at each look at it, and what its frame of another site does. */
let looks: Node[][];
let frame: () => Node[];
let frameSessions: Map<string, string>;
const send = vi.fn(async (method: string, _params?: CdpParams, session?: string) => {
  if (method === 'Page.captureScreenshot') return { data: 'pixels' };
  if (session) return snapshotOf(frame());
  return snapshotOf((looks.length > 1 ? looks.shift() : looks[0]) ?? []);
});

beforeEach(() => {
  looks = [[{ drawn: 'Welcome' }]];
  frame = () => [];
  send.mockClear();
  frameSessions = new Map([['frame', 'other-site']]);
  // SAFETY: only these two commands are sent, each answered in Chromium's shape.
  const cdp = stub<BrowserCdp>({ send: send as BrowserCdp['send'], frameSessions });
  vi.spyOn(BrowserCdp, 'for').mockReturnValue(cdp);
  hideFromAgents({ username: 'sam', password: PASSWORD });
});
afterEach(forgetScrubForTests);

const take = () => takePicture(PAGE, BrowserCdp.for(PAGE), { format: 'png' });

describe('a picture of a page', () => {
  it('is taken without a look at the page while no login was used', async () => {
    forgetScrubForTests();
    looks = [[{ drawn: PASSWORD }]];
    expect(await take()).toBe('pixels');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Node[]]>([
    ['nothing of it', [{ drawn: 'Welcome' }]],
    ['its dots', [{ value: PASSWORD, attributes: ['type', 'PASSWORD'] }]],
    ['it as a choice nobody made', choice(PASSWORD)],
    ['dots by style', [{ value: PASSWORD, dots: 'disc', attributes: ['type', 'text'] }]],
  ])('is taken of a page that shows %s', async (_what, nodes) => {
    looks = [nodes];
    expect(await take()).toBe('pixels');
  });

  it.each<[string, Node[]]>([
    ['as text', [{ drawn: `Your password is ${PASSWORD}.` }]],
    ['letter by letter', [...PASSWORD].map((drawn) => ({ drawn }))],
    ['spread out', [{ drawn: [...PASSWORD].join(' ') }]],
    ['in a field', [{ value: PASSWORD, attributes: ['type', 'text'] }]],
    ['one letter in each field', [...PASSWORD].map((value) => ({ value }))],
    ['as the choice of a closed list', choice(PASSWORD, { isChosen: true })],
    ['as a choice in an open list', choice(PASSWORD, { isHidden: false })],
    ['as the label of a choice', choice('x', { isChosen: true, attributes: ['label', PASSWORD] })],
    ['as the label of a group', [{ name: 'OPTGROUP', attributes: ['label', PASSWORD] }]],
    ['in place of an image', [{ name: 'IMG', attributes: ['alt', PASSWORD] }]],
    ['as a hint in a field', [{ attributes: ['placeholder', PASSWORD] }]],
  ])('is not taken of a page that shows the password %s', async (_how, nodes) => {
    looks = [nodes];
    await expect(take()).rejects.toThrow('takes no picture');
    expect(send).not.toHaveBeenCalledWith('Page.captureScreenshot', expect.anything());
  });

  it('is thrown away when the password came up meanwhile', async () => {
    looks = [[{ drawn: 'Welcome' }], [{ drawn: PASSWORD }]];
    await expect(take()).rejects.toThrow('takes no picture');
  });

  it('is not taken when a frame of another site shows it, but is when that frame went away', async () => {
    frame = () => [{ drawn: PASSWORD }];
    await expect(take()).rejects.toThrow('takes no picture');
    frame = () => {
      frameSessions.clear();
      throw new Error('gone');
    };
    expect(await take()).toBe('pixels');
  });

  it('is not taken when a frame is there but cannot be read', async () => {
    frame = () => {
      throw new Error('timed out');
    };
    await expect(take()).rejects.toThrow('could not read a frame');
    expect(send).not.toHaveBeenCalledWith('Page.captureScreenshot', expect.anything());
  });
});
