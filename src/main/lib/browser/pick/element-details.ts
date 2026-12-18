import { z } from 'zod';
import type { PickedElement, ViewRect } from '../../../../shared/types/browser';
import { captureMainException } from '../../sentry/init';
import { quadBox } from '../driver/actionability';
import type { CdpParams } from '../types';
import { PAGE_ELEMENT_INFO, type PageElementInfo } from './page-element-info';
import { partLabel } from './part-label';
import { PART_FACTS } from './pick-marks';

/** The CDP calls picking needs; the page's BrowserCdp in the app, a fake in tests. */
export type PickCdp = {
  send<T>(method: string, params?: CdpParams): Promise<T>;
};

/** Everything about one element except its picture and its mapped source path. */
export type ElementDetails = Omit<PickedElement, 'id' | 'url' | 'cropDataUrl' | 'source'> & {
  /** Null when the element has no box, e.g. display: none. */
  box: ViewRect | null;
  source: PageElementInfo['source'];
};

export const OBJECT_GROUP = 'frink-pick';
const MAX_OUTER_HTML = 300;
const MAX_SELECTOR = 300;
const MAX_TEXT = 200;
const MAX_STYLE_VALUE = 120;

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
const PLAIN_STYLES = [
  'display',
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
] as const;
// Values that say nothing about how the element looks.
const NOISE = new Set(['rgba(0, 0, 0, 0)', '0px', 'normal', 'none']);

const capped = (max: number) => z.string().transform((value) => value.slice(0, max));
const pageInfoSchema = z.object({
  selector: capped(MAX_SELECTOR).catch(''),
  text: capped(MAX_TEXT).catch(''),
  components: z
    .array(capped(80))
    .catch([])
    .transform((names) => names.slice(0, 4)),
  source: z
    .object({
      file: capped(1000),
      line: z.number().int().min(1).max(10_000_000).optional().catch(undefined),
      column: z.number().int().min(0).max(10_000_000).optional().catch(undefined),
      approximate: z.boolean().catch(true),
    })
    .nullable()
    .catch(null),
});

type CdpNode = { localName?: string; nodeName: string };
type CdpBoxModel = { model: { border: number[] } };
type CdpStyles = { computedStyle: Array<{ name: string; value: string }> };
type CdpCallResult = { result: { value?: unknown }; exceptionDetails?: unknown };
type AxNode = { role?: { value?: unknown }; name?: { value?: unknown } };

/** Four side values written the way CSS shorthand would. */
function shorthand(values: string[]): string {
  const [top, right, bottom, left] = values;
  if (values.every((value) => value === top)) return top ?? '';
  if (top === bottom && right === left) return `${top} ${right}`;
  return values.join(' ');
}

/** A short, readable subset of the computed style: the properties people ask agents to change. */
function keyStyles(computed: CdpStyles['computedStyle']): Record<string, string> {
  const map = new Map(computed.map(({ name, value }) => [name, value]));
  const styles: Record<string, string> = {};
  const keep = (name: string, value: string | undefined) => {
    if (value && !NOISE.has(value)) styles[name] = value.slice(0, MAX_STYLE_VALUE);
  };
  for (const name of PLAIN_STYLES) keep(name, map.get(name));
  keep('padding', shorthand(SIDES.map((side) => map.get(`padding-${side}`) ?? '0px')));
  keep('margin', shorthand(SIDES.map((side) => map.get(`margin-${side}`) ?? '0px')));
  keep('border-radius', shorthand(CORNERS.map((c) => map.get(`border-${c}-radius`) ?? '0px')));
  const display = map.get('display') ?? '';
  if (display.includes('flex') || display.includes('grid')) keep('gap', map.get('gap'));
  return styles;
}

function boxOf(border: number[]): ViewRect | null {
  return border.length < 8 ? null : quadBox(border);
}

async function boxFor(cdp: PickCdp, backendNodeId: number): Promise<ViewRect | null> {
  try {
    const { model } = await cdp.send<CdpBoxModel>('DOM.getBoxModel', { backendNodeId });
    return boxOf(model.border);
  } catch {
    return null;
  }
}

async function stylesFor(cdp: PickCdp, backendNodeId: number): Promise<Record<string, string>> {
  try {
    const { nodeIds } = await cdp.send<{ nodeIds: number[] }>(
      'DOM.pushNodesByBackendIdsToFrontend',
      { backendNodeIds: [backendNodeId] },
    );
    const nodeId = nodeIds[0];
    if (!nodeId) return {};
    const { computedStyle } = await cdp.send<CdpStyles>('CSS.getComputedStyleForNode', { nodeId });
    return keyStyles(computedStyle);
  } catch {
    return {};
  }
}

/** The markup up to the cap; a cut inside a later tag goes back to where that tag starts, so
 * the agent never reads half of one, while an opening tag longer than the cap keeps its start. */
export function trimHtml(html: string): string {
  if (html.length <= MAX_OUTER_HTML) return html;
  const head = html.slice(0, MAX_OUTER_HTML);
  const open = head.lastIndexOf('<');
  return `${head.slice(0, open > 0 && open > head.lastIndexOf('>') ? open : head.length)}…`;
}

async function outerHtmlFor(cdp: PickCdp, backendNodeId: number): Promise<string> {
  const { outerHTML } = await cdp.send<{ outerHTML: string }>('DOM.getOuterHTML', {
    backendNodeId,
  });
  return trimHtml(outerHTML);
}

/** The node's accessible role and name, as Chromium computes them; empty when it has none. */
async function accessibleFor(cdp: PickCdp, backendNodeId: number) {
  try {
    const { nodes } = await cdp.send<{ nodes: AxNode[] }>('Accessibility.getPartialAXTree', {
      backendNodeId,
      fetchRelatives: false,
    });
    const node = nodes[0];
    return { role: String(node?.role?.value ?? ''), name: String(node?.name?.value ?? '') };
  } catch (error) {
    captureMainException(error, { surface: 'browser-pick-label' });
    return { role: '', name: '' };
  }
}

/** Selector, text and framework source as the page reports them, validated and capped. */
async function pageInfoFor(cdp: PickCdp, backendNodeId: number): Promise<PageElementInfo | null> {
  try {
    const { object } = await cdp.send<{ object: { objectId?: string } }>('DOM.resolveNode', {
      backendNodeId,
      objectGroup: OBJECT_GROUP,
    });
    if (!object.objectId) return null;
    const reply = await cdp.send<CdpCallResult>('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: PAGE_ELEMENT_INFO,
      returnByValue: true,
    });
    if (reply.exceptionDetails) return null;
    const parsed = pageInfoSchema.safeParse(reply.result.value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const partFactsSchema = z.object({
  tag: z.string(),
  text: z.string(),
  width: z.number(),
  height: z.number(),
});

/** The pointed-at part in words with its size, `Button “Save” · 80 × 32`; null once it is gone. */
export async function hoverLabel(cdp: PickCdp, objectId: string): Promise<string | null> {
  try {
    const [{ node }, reply] = await Promise.all([
      cdp.send<{ node: { backendNodeId: number } }>('DOM.describeNode', { objectId }),
      cdp.send<CdpCallResult>('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: PART_FACTS,
        returnByValue: true,
      }),
    ]);
    const facts = partFactsSchema.parse(reply.result.value);
    const accessible = await accessibleFor(cdp, node.backendNodeId);
    const label = partLabel({ ...accessible, text: facts.text, tag: facts.tag, components: [] });
    return `${label} · ${facts.width} × ${facts.height}`;
  } catch {
    return null;
  }
}

/** Gathers one picked element; null when it has left the page since it was picked. */
export async function elementDetails(
  cdp: PickCdp,
  backendNodeId: number,
): Promise<ElementDetails | null> {
  let node: CdpNode;
  let outerHtml: string;
  try {
    ({ node } = await cdp.send<{ node: CdpNode }>('DOM.describeNode', { backendNodeId }));
    outerHtml = await outerHtmlFor(cdp, backendNodeId);
  } catch {
    return null;
  }
  const [box, styles, info, accessible] = await Promise.all([
    boxFor(cdp, backendNodeId),
    stylesFor(cdp, backendNodeId),
    pageInfoFor(cdp, backendNodeId),
    accessibleFor(cdp, backendNodeId),
  ]);
  const tag = (node.localName || node.nodeName.toLowerCase()).slice(0, 40);
  const text = info?.text ?? '';
  const components = info?.components ?? [];
  return {
    selector: info?.selector || tag,
    tag,
    label: partLabel({ ...accessible, text, tag, components }),
    text,
    outerHtml,
    rect: box ?? { x: 0, y: 0, width: 0, height: 0 },
    box,
    components,
    source: info?.source ?? null,
    styles,
  };
}
