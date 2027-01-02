import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { BrowserCdp } from '../driver';
import { objectIdFor } from '../driver/actionability';
import type { BrowserPage } from '../types';

/** How long a place has to say what stands in its fields. */
const READ_MS = 2_000;
/** Stands for a place that did not answer: something can be typed there. Never the same as what stood
 * anywhere before, also when that place did not answer then either. */
const unread = (): string => `unread ${randomUUID()}`;

/** What a place answers. Its page can have changed how arrays work, so nothing else counts. */
const answerSchema = z.array(z.string());

/** Runs in each frame of a page, so it can use nothing from outside. Gives which text
 * stands in which field, or, given what to keep, empties the others. A hidden one counts: "Back" can show it again. */
// Reason: it runs as text inside the page, so its tests do not show in coverage.
// fallow-ignore-next-line complexity
function textFields(this: ShadowRoot | Window, keep: string[] | null): string[] {
  const isText = (field: Element): field is HTMLInputElement | HTMLTextAreaElement =>
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement &&
      !/^(hidden|submit|button|reset|image|checkbox|radio|range|color|file)$/.test(field.type));
  const fieldsIn = (root: Document | ShadowRoot): Element[] =>
    [...root.querySelectorAll('*')].flatMap((each) =>
      each.shadowRoot ? [each, ...fieldsIn(each.shadowRoot)] : [each],
    );
  // A page can also make any part of itself a field. Text in one stands in the outermost such part.
  const isEditor = (each: Element): each is HTMLElement =>
    each instanceof HTMLElement && each.isContentEditable && !each.parentElement?.isContentEditable;
  const textIn = (field: Element): string => {
    if (isText(field)) return field.value;
    return isEditor(field) ? (field.textContent ?? '').trim() : '';
  };
  // With the field it stands in: a card's code can be the same as a number that stood elsewhere.
  const nameOf = (field: Element): string =>
    JSON.stringify([
      ...['name', 'id', 'autocomplete'].map((each) => field.getAttribute(each)),
      textIn(field),
    ]);
  const root = this instanceof ShadowRoot ? this : document;
  const filled = fieldsIn(root).filter((each) => textIn(each) !== '');
  for (const field of keep ? filled.filter((each) => !keep.includes(nameOf(each))) : []) {
    if (isText(field)) {
      // A page's framework watches its own setter, and would put the text back.
      const own = Object.getPrototypeOf(field);
      Object.getOwnPropertyDescriptor(own, 'value')?.set?.call(field, '');
    } else field.textContent = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return filled.map(nameOf);
}

/** Null when it takes too long or fails. */
const inTime = <T>(work: Promise<T>): Promise<T | null> =>
  Promise.race([work, sleep(READ_MS, null, { ref: false })]).catch(() => null);

/** Somewhere text can stand. Answers as `textFields` does, or null when nobody can say. */
type Place = (keep: string[] | null) => Promise<string[] | null>;

type DomNode = {
  backendNodeId: number;
  shadowRootType?: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};

/** The parts of a page that its own scripts cannot look into. Agents can: they use the debugger too. */
function closedRoots(node: DomNode): number[] {
  const { children = [], shadowRoots = [], contentDocument } = node;
  const inside = [...children, ...shadowRoots, ...(contentDocument ? [contentDocument] : [])];
  const own = node.shadowRootType === 'closed' ? [node.backendNodeId] : [];
  return [...own, ...inside.flatMap(closedRoots)];
}

async function closedPlaces(cdp: BrowserCdp, sessionId?: string): Promise<Place[]> {
  const whole = { depth: -1, pierce: true };
  const { root } = await cdp.send<{ root: DomNode }>('DOM.getDocument', whole, sessionId);
  return closedRoots(root).map((backendNodeId) => async (keep) => {
    const objectId = await objectIdFor(cdp, { backendNodeId, sessionId, label: 'closed part' });
    const { result } = await cdp.send<{ result: { value?: unknown } }>(
      'Runtime.callFunctionOn',
      {
        objectId,
        functionDeclaration: textFields.toString(),
        arguments: [{ value: keep }],
        returnByValue: true,
      },
      sessionId,
    );
    return answerSchema.parse(result.value);
  });
}

function framePlaces({ webContents }: BrowserPage): Place[] {
  return webContents.mainFrame.framesInSubtree.map(
    (frame) => async (keep) =>
      answerSchema.parse(
        await frame.executeJavaScript(`(${textFields.toString()})(${JSON.stringify(keep)})`),
      ),
  );
}

/** By process of the page. One that does not say what parts it has counts as a place that does not
 * answer. */
function closedParts({ webContents }: BrowserPage): Promise<Place[]>[] {
  const cdp = BrowserCdp.for(webContents);
  return [undefined, ...cdp.frameSessions.values()].map(
    async (id) => (await inTime(closedPlaces(cdp, id))) ?? [async () => null],
  );
}

async function ask(place: Place, keep: string[] | null): Promise<string[]> {
  return (await inTime(place(keep))) ?? [unread()];
}

type Use = (place: Place) => Promise<string[]>;

/** Frames are asked at once, without waiting for the closed parts: the owner can start to type. */
async function inEach(pages: readonly BrowserPage[], use: Use): Promise<string[]> {
  const inParts = async (parts: Promise<Place[]>) =>
    (await Promise.all((await parts).map(use))).flat();
  const all = pages.flatMap((page) => [
    ...framePlaces(page).map(use),
    ...closedParts(page).map(inParts),
  ]);
  return (await Promise.all(all)).flat();
}

/** What stands in the text fields of these pages and of every frame in them. */
export const typedOn = (pages: readonly BrowserPage[]): Promise<string[]> =>
  inEach(pages, (place) => ask(place, null));

/** Empties the fields that hold something else than `before`. What was there before goes to no frame
 * of another site. */
export async function clearTyped(
  pages: readonly BrowserPage[],
  before: ReadonlySet<string>,
): Promise<void> {
  await inEach(pages, async (place) => {
    // Without an answer nothing is emptied: what the agent filled in would go too.
    const stands = await inTime(place(null));
    return stands
      ? ask(
          place,
          stands.filter((text) => before.has(text)),
        )
      : [];
  });
}
