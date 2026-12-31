import type { Written } from '../../../../../shared/lib/browser/written';
import type { BrowserActInput } from '../../../mcp/browser-tools/schemas';
import { type ResolvedNode, resolveNode } from '../actionability';
import type { BrowserCdp } from '../cdp-session';
import {
  type AxNode,
  axString,
  captureStable,
  type FrameCapture,
  type MayReadFrame,
} from '../frames';

/** Whether these words may leave the page now. A yes is for one time and is used up by asking,
 * unless this is only a look ahead. */
export type MaySend = (written: Written, isLook?: boolean) => boolean;

type Field = { node: AxNode; frame: Frame; name: string; text: string; isMessage: boolean };
type Frame = { capture: FrameCapture; byId: Map<string, AxNode> };
type Spot = { node: AxNode; frame: Frame };

/** Pressing these chooses or fills something in; it does not send. */
const HARMLESS = new Set(
  'textbox searchbox combobox listbox option checkbox radio switch tab slider spinbutton'.split(
    ' ',
  ),
);
const PRESSABLE = new Set(['button', 'link', 'menuitem', ...HARMLESS]);
const LOOKUPS = new Set(['searchbox', 'spinbutton']);
/** What a message and its own send button sit in together. */
const HOLDERS = new Set(['form', 'dialog', 'alertdialog']);
/** A one-line box with this many words is a chat message, whatever the page calls it. */
const CHAT_WORDS = 4;
const ADDRESS = /[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[^\s<>()"',;:.]+/g;

const propOf = (node: AxNode, name: string) =>
  node.properties?.find((each) => each.name === name)?.value.value;

function* framesOf(capture: FrameCapture): Generator<Frame> {
  yield { capture, byId: new Map(capture.nodes.map((node) => [node.nodeId, node])) };
  for (const child of capture.frames.values()) if ('nodes' in child) yield* framesOf(child);
}

/** The node and what it sits in, from the inside out. */
function* upFrom({ node, frame }: Spot): Generator<AxNode> {
  for (let at: AxNode | undefined = node; at; at = frame.byId.get(at.parentId ?? '')) yield at;
}

const nearest = (spot: Spot, roles: ReadonlySet<string>): AxNode | undefined =>
  upFrom(spot).find((node) => roles.has(axString(node.role)));

/** Scripts that put no spaces between words. A page's own copy of this is in `script-guard.ts`. */
const UNSPACED =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const parts = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Without spaces, the parts a sentence falls into are about half words: a place name has many too. */
const wordsIn = (run: string): number =>
  UNSPACED.test(run)
    ? Math.ceil([...parts.segment(run)].filter((part) => part.isWordLike).length / 2)
    : 1;

const words = (text: string): number =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .reduce((sum, run) => sum + wordsIn(run), 0);

const isSecret = (node: AxNode, { capture }: Frame): boolean =>
  Boolean(capture.hints.byNode.get(node.backendDOMNodeId ?? 0)?.secret);

/** Whether someone can write here, other than a password. */
const isBox = (node: AxNode, frame: Frame): boolean =>
  !node.ignored &&
  Boolean(propOf(node, 'editable')) &&
  !propOf(node, 'readonly') &&
  !isSecret(node, frame);

const isLong = (node: AxNode): boolean =>
  propOf(node, 'multiline') === true || propOf(node, 'editable') === 'richtext';

/** A box that finds something or counts. */
const isLookupBox = (spot: Spot): boolean =>
  LOOKUPS.has(axString(spot.node.role)) || Boolean(nearest(spot, new Set(['search'])));

/** Words for a person, by the box alone. A line that offers things to pick is used for both. */
const isWords = (node: AxNode, text: string): boolean =>
  isLong(node) || (words(text) >= CHAT_WORDS && axString(node.role) !== 'combobox');

function fieldOf(node: AxNode, frame: Frame): Field | null {
  const text = axString(node.value).trim();
  if (!text || !isBox(node, frame)) return null;
  const isMessage = isWords(node, text) && !isLookupBox({ node, frame });
  return { node, frame, name: axString(node.name), text, isMessage };
}

function fieldsIn(frames: Frame[]): Field[] {
  const all = frames.flatMap((frame) =>
    frame.capture.nodes.flatMap((node) => fieldOf(node, frame) ?? []),
  );
  // Where a longer box beside it is filled too, a one-line one is its subject or its title.
  const long = all.filter(
    ({ node, isMessage }) => isMessage && propOf(node, 'multiline') !== false,
  );
  const besides = new Set(long.map((each) => nearest(each, HOLDERS)));
  const isTitle = (each: Field) => !long.includes(each) && besides.has(nearest(each, HOLDERS));
  return all.map((each) => ({ ...each, isMessage: each.isMessage && !isTitle(each) }));
}

// What the agent itself typed into, by document: the page put any other text there.
type Typed = { navGen: number; nodes: Set<string>; blind: boolean };
const typedInto = new WeakMap<BrowserCdp, Typed>();
const nodeKey = (sessionId: string | undefined, id: number | undefined) => `${sessionId}:${id}`;

/** The agent typed into this field, or, with null, into whatever had the focus. */
export function noteTyped(cdp: BrowserCdp, node: ResolvedNode | null): void {
  const known = typedInto.get(cdp);
  const typed =
    known?.navGen === cdp.navGen
      ? known
      : { navGen: cdp.navGen, nodes: new Set<string>(), blind: false };
  if (node) typed.nodes.add(nodeKey(node.sessionId, node.backendNodeId));
  else typed.blind = true;
  typedInto.set(cdp, typed);
}

function isTyped(cdp: BrowserCdp, { node, frame }: Field): boolean {
  const typed = typedInto.get(cdp);
  if (typed?.navGen !== cdp.navGen) return false;
  return typed.blind || typed.nodes.has(nodeKey(frame.capture.sessionId, node.backendDOMNodeId));
}

const AT_POINT = (x: number, y: number) =>
  `(()=>{let x=${x},y=${y},r=document,e;for(;;){const n=r.elementFromPoint(x,y);if(!n||n===e)return e;e=n;if(e.shadowRoot)r=e.shadowRoot;else if(e.tagName==="IFRAME"&&e.contentDocument){const b=e.getBoundingClientRect();x-=b.x+e.clientLeft;y-=b.y+e.clientTop;r=e.contentDocument}else return e}})()`;

/** The element at a point of the view; null when there is none to be told. */
async function nodeAt(cdp: BrowserCdp, x: number, y: number): Promise<number | null> {
  const { result } = await cdp.send<{ result: { objectId?: string } }>('Runtime.evaluate', {
    expression: AT_POINT(x, y),
  });
  if (!result.objectId) return null;
  const { node } = await cdp.send<{ node: { backendNodeId: number } }>('DOM.describeNode', {
    objectId: result.objectId,
  });
  return node.backendNodeId;
}

async function targetOf(
  cdp: BrowserCdp,
  input: BrowserActInput,
  frames: Frame[],
): Promise<Spot | null> {
  if (input.action === 'dialog') return null;
  const named = await resolveNode(cdp, { ref: input.ref, selector: input.selector });
  if (named)
    return find(
      frames,
      (node, { capture }) =>
        node.backendDOMNodeId === named.backendNodeId && capture.sessionId === named.sessionId,
    );
  if (input.action === 'press') return find(frames, hasFocus);
  if (!('x' in input) || input.x === undefined || input.y === undefined) return null;
  const id = await nodeAt(cdp, input.x, input.y);
  return find(frames, (node) => id !== null && node.backendDOMNodeId === id);
}

const hasFocus = (node: AxNode): boolean =>
  propOf(node, 'focused') === true && axString(node.role) !== 'RootWebArea';

function find(frames: Frame[], matches: (node: AxNode, frame: Frame) => boolean): Spot | null {
  for (const frame of frames) {
    const node = frame.capture.nodes.find((each) => matches(each, frame));
    if (node) return { node, frame };
  }
  return null;
}

const MOVES = new Set(
  'Tab Escape Esc Backspace Delete Del Insert Home End PageUp PageDown ArrowUp ArrowDown ArrowLeft ArrowRight Up Down Left Right Shift Alt Control Meta'.split(
    ' ',
  ),
);
const EDITS = new Set(['a', 'c', 'x', 'v', 'z']);

type Press = Extract<BrowserActInput, { action: 'press' }>;

const isInField = (target: Spot | null): boolean =>
  Boolean(target && propOf(target.node, 'editable'));

/** In a search box Enter finds something, and with Shift it starts a new line where there can be one. */
const enterSends = (target: Spot | null, isShifted: boolean): boolean =>
  !(target && (isLookupBox(target) || (isShifted && isLong(target.node))));

/** Whether a key can send what is written: Enter, a shortcut, or Space on a button. */
function keySends({ key, modifiers = [] }: Press, target: Spot | null): boolean {
  if (MOVES.has(key)) return false;
  if (modifiers.some((each) => each !== 'Shift')) return !EDITS.has(key.toLowerCase());
  const isEnter = key === 'Enter' || key === 'Return';
  return isEnter ? enterSends(target, modifiers.includes('Shift')) : !isInField(target);
}

function opensAnotherPage(cdp: BrowserCdp, spot: Spot): boolean {
  const link = nearest(spot, PRESSABLE);
  if (!link || axString(link.role) !== 'link') return false;
  const [there] = String(propOf(link, 'url') ?? '').split('#');
  return /^https?:/.test(there) && there !== cdp.url.split('#')[0];
}

/** Whether pressing there can send this message. Text the page put in itself, such as a site's own
 * opening line, is only sent from the form it is in; what the agent typed may be sent from anywhere. */
function canSend(cdp: BrowserCdp, message: Field, spot: Spot | null): boolean {
  if (!spot || isTyped(cdp, message)) return true;
  const holder = nearest(message, HOLDERS);
  if (!holder) return !opensAnotherPage(cdp, spot);
  return spot.frame === message.frame && upFrom(spot).some((node) => node === holder);
}

function addressesBeside(message: Field): string[] {
  const holder = nearest(message, HOLDERS);
  if (!holder) return [];
  const { frame } = message;
  const shown = frame.capture.nodes.filter(
    (node) => !node.ignored && upFrom({ node, frame }).some((each) => each === holder),
  );
  const isOwn = (node: AxNode) =>
    upFrom({ node, frame }).some((each) => each === message.node || isSecret(each, frame));
  const found = shown.flatMap((node) =>
    isOwn(node) ? [] : (`${axString(node.name)} ${axString(node.value)}`.match(ADDRESS) ?? []),
  );
  return [...new Set(found)].sort();
}

/** The messages, else the short texts that could be one: only the agent knows what those are for. */
function heldIn(fields: Field[]) {
  const messages = fields.filter(({ isMessage }) => isMessage);
  const isUnsure = messages.length === 0;
  return { held: isUnsure ? fields.filter((each) => !isLookupBox(each)) : messages, isUnsure };
}

type Page = { cdp: BrowserCdp; frames: Frame[]; fields: Field[] };

function describe(
  { cdp, frames, fields: all }: Page,
  spot: Spot | null,
  among = all,
): Written | null {
  const { held, isUnsure } = heldIn(among);
  if (held.length === 0) return null;
  const others = all.filter((each) => !each.isMessage && !held.includes(each));
  const known = others.map(({ name, text }) => ({ name, value: text }));
  const addresses = [...new Set(held.flatMap(addressesBeside))].filter(
    (address) => !known.some(({ value }) => value.includes(address)),
  );
  const pressed = spot && (nearest(spot, PRESSABLE) ?? spot.node);
  const [url] = cdp.url.split(/[?#]/);
  const thread = cdp.url.slice(url.length);
  const isAddressed = addresses.length > 0 || known.some(({ value }) => value.search(ADDRESS) >= 0);
  return {
    url,
    thread: isAddressed || !thread ? undefined : thread,
    title: axString(frames[0].capture.nodes[0]?.name),
    button: (pressed && axString(pressed.name)) || null,
    fields: [...known, ...(addresses.length ? [{ name: '', value: addresses.join(', ') }] : [])],
    messages: held.map(({ name, text }) => ({ name, value: text })),
    isUnsure,
  };
}

async function readPage(cdp: BrowserCdp, mayReadFrame?: MayReadFrame): Promise<Page> {
  const frames = [...framesOf(await captureStable(cdp, {}, mayReadFrame))];
  return { cdp, frames, fields: fieldsIn(frames) };
}

/** The message this step could send; null when there is none, or the step sends nothing. */
export async function writtenBefore(
  cdp: BrowserCdp,
  input: BrowserActInput,
  mayReadFrame?: MayReadFrame,
): Promise<Written | null> {
  if (!['click', 'dblclick', 'drag', 'press'].includes(input.action)) return null;
  const page = await readPage(cdp, mayReadFrame);
  if (page.fields.length === 0) return null;
  const spot = await targetOf(cdp, input, page.frames);
  if (input.action === 'press') {
    if (!keySends(input, spot)) return null;
  } else if (spot && HARMLESS.has(axString(nearest(spot, PRESSABLE)?.role))) return null;
  const among = page.fields.filter((each) => canSend(cdp, each, spot));
  return describe(page, spot, among);
}

/** What a script could send: anything written on the page. */
export async function writtenOn(
  cdp: BrowserCdp,
  mayReadFrame?: MayReadFrame,
): Promise<Written | null> {
  return describe(await readPage(cdp, mayReadFrame), null);
}
