// Ported from openclaw (MIT, Copyright (c) 2026 OpenClaw Foundation), extensions/browser/src/browser/cdp-role-snapshot*.ts.
import { z } from 'zod';
import type { BrowserCdp } from './cdp-session';
import type { DomHint } from './dom-hints';
import {
  type AxNode,
  axString,
  captureStable,
  countNodes,
  type FrameCapture,
  type MayReadFrame,
  showsSecretField,
  TEXT_INPUTS,
} from './frames';
import {
  capSnapshot,
  type CappedSnapshot,
  clip,
  FULL_TEXT,
  linesToText,
  SHORT_TEXT,
  type TextLimits,
} from './output';
import { type RefEntry, type RefTable, StaleRefError } from './ref-table';

type SnapshotMode = 'compact' | 'interactive';

export type SnapshotOptions = {
  scopeRef?: string;
  interactiveOnly?: boolean;
  query?: string;
  /** Long text in full, not cut at 100 characters. */
  fullText?: boolean;
  mayReadFrame?: MayReadFrame;
};

export type PageSnapshot = CappedSnapshot & {
  axNodes: number;
  /** A field for a password, a code or a card is showing. */
  asksSecret: boolean;
};

function roleSet(words: string): ReadonlySet<string> {
  return new Set(words.split(' '));
}

const INTERACTIVE = roleSet(
  'button checkbox combobox link listbox menuitem menuitemcheckbox menuitemradio option radio searchbox slider spinbutton switch tab textbox treeitem',
);
/** Containers that get a ref so a snapshot can be scoped to them. */
const SCOPE_ROLES = roleSet(
  'alertdialog article banner complementary contentinfo dialog form grid list main menu navigation region search table tabpanel tree',
);
/** Unnamed containers whose children move up a level in compact mode. */
const STRUCTURAL = roleSet(
  'application directory group menubar row rowgroup tablist toolbar treegrid',
);
const TRANSPARENT = new Set(['none', 'presentation', 'generic', 'LabelText', 'MenuListPopup']);
const DROPPED = new Set(['InlineTextBox', 'LineBreak', 'ListMarker']);
// No 'focused': it moves on every click and would fill each action's delta.
const STATES = ['checked', 'disabled', 'expanded', 'pressed', 'selected'] as const;
const LABELS = new Map([
  ['RootWebArea', 'document'],
  ['StaticText', 'text'],
  ['Iframe', 'iframe'],
]);
const AX_LEVEL = z.number();
const CLICKABLE_TEXT_MAX = 80;
const MASKED_VALUE = '••••';

function stateSuffix(node: AxNode): string {
  const props = new Map((node.properties ?? []).map((p) => [p.name, p.value.value]));
  let suffix = '';
  for (const state of STATES) {
    const value = props.get(state);
    if (value === true || value === 'true') suffix += ` [${state}]`;
    else if (value === 'mixed') suffix += ` [${state}=mixed]`;
  }
  const level = AX_LEVEL.safeParse(props.get('level'));
  return level.success ? `${suffix} [level=${level.data}]` : suffix;
}

type FrameRender = {
  frame: FrameCapture;
  byId: Map<string, AxNode>;
  interactiveBelow: Map<string, boolean>;
};

type RenderState = {
  refs: RefTable;
  mode: SnapshotMode;
  limits: TextLimits;
  lines: string[];
};

function hasInteractiveDescendant(render: FrameRender, node: AxNode): boolean {
  const known = render.interactiveBelow.get(node.nodeId);
  if (known !== undefined) return known;
  render.interactiveBelow.set(node.nodeId, false);
  const found = (node.childIds ?? []).some((id) => {
    const child = render.byId.get(id);
    return Boolean(
      child && (INTERACTIVE.has(axString(child.role)) || hasInteractiveDescendant(render, child)),
    );
  });
  render.interactiveBelow.set(node.nodeId, found);
  return found;
}

function isStaticText(role: string): boolean {
  return role === 'StaticText';
}

function isInteractive(role: string): boolean {
  return INTERACTIVE.has(role);
}

/** Names of the nearest descendants whose role is `wanted`. */
function descendantNames(
  render: FrameRender,
  node: AxNode,
  wanted: (role: string) => boolean,
  parts: string[] = [],
): string[] {
  for (const id of node.childIds ?? []) {
    const child = render.byId.get(id);
    if (!child) continue;
    if (wanted(axString(child.role))) parts.push(axString(child.name));
    else descendantNames(render, child, wanted, parts);
  }
  return parts;
}

function isEmitted(role: string, name: string, hasRef: boolean, mode: SnapshotMode): boolean {
  if (mode === 'interactive') return hasRef && !SCOPE_ROLES.has(role);
  return !(STRUCTURAL.has(role) && !name && !hasRef);
}

/** How one accessibility node shows up in the snapshot. */
type NodeView = {
  role: string;
  backendId?: number;
  label: string;
  name: string;
  /** Has a line of its own; otherwise its children move up a level. */
  emitted: boolean;
  wantsRef: boolean;
  secret: boolean;
};

function isClickable(render: FrameRender, node: AxNode, role: string, hint?: DomHint): boolean {
  if (INTERACTIVE.has(role) || !(hint?.clickable || hint?.pointer)) return false;
  return !hasInteractiveDescendant(render, node);
}

function isTransparent(node: AxNode, view: Omit<NodeView, 'emitted'>, parentName: string): boolean {
  if (node.ignored) return true;
  if (TRANSPARENT.has(view.role)) return view.label !== 'clickable';
  return view.role === 'StaticText' && (!view.name || parentName.includes(view.name));
}

function isOverlay(render: FrameRender, backendId: number | undefined): boolean {
  return backendId !== undefined && render.frame.hints.overlay.has(backendId);
}

function nodeLabel(role: string): string {
  return LABELS.get(role) ?? role;
}

function isRefRole(role: string): boolean {
  return INTERACTIVE.has(role) || SCOPE_ROLES.has(role);
}

/** A clickable div without an accessible name is named by its text. */
function nodeName(render: FrameRender, node: AxNode, clickable: boolean, max: number): string {
  const own = clip(axString(node.name), max);
  if (own || !clickable) return own;
  const shown = descendantNames(render, node, isStaticText).join(' ');
  return clip(shown, max === SHORT_TEXT.name ? CLICKABLE_TEXT_MAX : max);
}

function viewNode(
  render: FrameRender,
  node: AxNode,
  { mode, limits }: RenderState,
  parentName: string,
): NodeView | null {
  const role = axString(node.role);
  const backendId = node.backendDOMNodeId;
  if (DROPPED.has(role) || isOverlay(render, backendId)) return null;
  const hint = backendId === undefined ? undefined : render.frame.hints.byNode.get(backendId);
  const clickable = isClickable(render, node, role, hint);
  const view = {
    role,
    backendId,
    label: clickable ? 'clickable' : nodeLabel(role),
    name: nodeName(render, node, clickable, limits.name),
    wantsRef: backendId !== undefined && (clickable || isRefRole(role)),
    secret: hint?.secret === true,
  };
  const emitted =
    !isTransparent(node, view, parentName) && isEmitted(role, view.name, view.wantsRef, mode);
  return { ...view, emitted };
}

function valueSuffix(node: AxNode, view: NodeView, max: number): string {
  const value = clip(axString(node.value), max);
  if (!value || value === view.name) return '';
  return ` value=${JSON.stringify(view.secret ? MASKED_VALUE : value)}`;
}

function nodeLine(
  render: FrameRender,
  state: RenderState,
  node: AxNode,
  view: NodeView,
  depth: number,
): string {
  const ref =
    view.wantsRef && view.backendId
      ? ` [ref=${assignRef(render.frame, state.refs, view.backendId, view.label, view.name)}]`
      : '';
  const name = view.name ? ` ${JSON.stringify(view.name)}` : '';
  return `${'  '.repeat(depth)}- ${view.label}${name}${ref}${stateSuffix(node)}${valueSuffix(node, view, state.limits.value)}`;
}

function renderChildFrame(
  render: FrameRender,
  state: RenderState,
  view: NodeView,
  depth: number,
): void {
  if (view.role !== 'Iframe' || !view.backendId) return;
  const child = render.frame.frames.get(view.backendId);
  if (child && 'error' in child) {
    state.lines.push(`${'  '.repeat(depth)}- (frame not readable: ${child.error})`);
  } else if (child && 'nodes' in child) {
    renderFrameInto(child, state, depth);
  }
}

/** The site of an iframe a snapshot leaves out, which takes its single line; null otherwise. */
function hiddenSite(render: FrameRender, view: NodeView): string | null {
  const child = view.role === 'Iframe' && view.backendId && render.frame.frames.get(view.backendId);
  return child && 'otherSite' in child ? child.otherSite : null;
}

function childParentName(
  render: FrameRender,
  node: AxNode,
  view: NodeView,
  parentName: string,
): string {
  // A label's own text repeats the name of the control it labels.
  if (view.role === 'LabelText') return descendantNames(render, node, isInteractive).join(' ');
  return view.emitted ? view.name : parentName;
}

function walkNode(
  render: FrameRender,
  state: RenderState,
  node: AxNode,
  depth: number,
  parentName: string,
): void {
  const view = viewNode(render, node, state, parentName);
  if (!view) return;
  const site = hiddenSite(render, view);
  if (site) {
    state.lines.push(`${'  '.repeat(depth)}- iframe (other site: ${site}, not shared)`);
    return;
  }
  if (view.emitted) state.lines.push(nodeLine(render, state, node, view, depth));
  const childDepth = view.emitted ? depth + 1 : depth;
  renderChildFrame(render, state, view, childDepth);
  if (TEXT_INPUTS.has(view.role)) return;
  const nextParentName = childParentName(render, node, view, parentName);
  for (const id of node.childIds ?? []) {
    const next = render.byId.get(id);
    if (next) walkNode(render, state, next, childDepth, nextParentName);
  }
}

function assignRef(
  frame: FrameCapture,
  refs: RefTable,
  backendNodeId: number,
  role: string,
  name: string,
): string {
  const target: Omit<RefEntry, 'ref'> = {
    backendNodeId,
    role,
    name: clip(name, SHORT_TEXT.name),
  };
  if (frame.sessionId) target.sessionId = frame.sessionId;
  if (frame.frameId) target.frameId = frame.frameId;
  if (frame.owner) target.owner = frame.owner;
  return refs.assign(target);
}

function renderFrameInto(
  frame: FrameCapture,
  state: RenderState,
  depth: number,
  rootBackendNodeId?: number,
): void {
  const render: FrameRender = {
    frame,
    byId: new Map(frame.nodes.map((n) => [n.nodeId, n])),
    interactiveBelow: new Map(),
  };
  const root =
    rootBackendNodeId === undefined
      ? (frame.nodes.find((n) => !n.parentId) ?? frame.nodes[0])
      : frame.nodes.find((n) => n.backendDOMNodeId === rootBackendNodeId);
  if (root) walkNode(render, state, root, depth, '');
}

/** Renders captured frames as indented role lines, assigning refs as it goes. Pure apart from refs. */
function renderCapture(
  capture: FrameCapture,
  refs: RefTable,
  mode: SnapshotMode,
  rootBackendNodeId?: number,
  limits = SHORT_TEXT,
): string[] {
  const state: RenderState = { refs, mode, limits, lines: [] };
  renderFrameInto(capture, state, 0, rootBackendNodeId);
  return state.lines;
}

/** The page as a role tree with refs, capped near 20 KB. Unscoped snapshots become the delta base. */
export async function snapshotPage(
  cdp: BrowserCdp,
  opts: SnapshotOptions = {},
): Promise<PageSnapshot> {
  const scope = opts.scopeRef ? cdp.refs.resolve(opts.scopeRef) : null;
  const ctx = scope
    ? { sessionId: scope.sessionId, frameId: scope.frameId, owner: scope.owner }
    : {};
  const capture = await captureStable(cdp, ctx, opts.mayReadFrame);
  const root = scope?.backendNodeId;
  if (scope && !capture.nodes.some((n) => n.backendDOMNodeId === root)) {
    throw new StaleRefError(scope.ref, 'the element is no longer on the page');
  }
  const render = (mode: SnapshotMode, limits?: TextLimits) =>
    renderCapture(capture, cdp.refs, mode, root, limits);
  const compact = render('compact');
  const axNodes = countNodes(capture);
  const asksSecret = showsSecretField(capture);
  if (!scope) {
    const whole = new Set(render('compact', FULL_TEXT));
    cdp.lastSnapshot = { lines: new Set(compact), whole, axNodes };
  }
  const { interactiveOnly, query, fullText } = opts;
  if (!interactiveOnly && !fullText) {
    const interactive = () => linesToText(render('interactive'), 'interactive', query);
    const capped = capSnapshot(linesToText(compact, 'compact', query), interactive);
    return { ...capped, axNodes, asksSecret };
  }
  const mode = interactiveOnly ? 'interactive' : 'compact';
  const lines = render(mode, fullText ? FULL_TEXT : SHORT_TEXT);
  return { ...capSnapshot(linesToText(lines, mode, query), null), mode, axNodes, asksSecret };
}

/** Delta bases above this many accessibility nodes are skipped: re-reading them is too slow. At 3,600
 * a read took about 0.2 s, at 12,000 about 1 s; an agent told nothing takes another look instead. */
const DELTA_MAX_AX_NODES = 6_000;
export const isTooLargeForDelta = (base: BrowserCdp['lastSnapshot']): boolean =>
  !!base && base.axNodes >= DELTA_MAX_AX_NODES;

function newLines(lines: string[], before: ReadonlySet<string>) {
  const current = new Set(lines);
  const removed = [...before].filter((line) => !current.has(line)).length;
  return { added: lines.filter((line) => !before.has(line)), removed };
}

/** Lines new since the last unscoped snapshot, and how many went away; null without a base. A change
 * in the part of a text that is cut off shows it whole. */
export async function snapshotDelta(
  cdp: BrowserCdp,
  mayReadFrame?: MayReadFrame,
  base = cdp.lastSnapshot,
): Promise<{ added: string[]; removed: number } | null> {
  if (!base || isTooLargeForDelta(base)) return null;
  const capture = await captureStable(cdp, {}, mayReadFrame);
  const lines = renderCapture(capture, cdp.refs, 'compact');
  const whole = renderCapture(capture, cdp.refs, 'compact', undefined, FULL_TEXT);
  cdp.lastSnapshot = {
    lines: new Set(lines),
    whole: new Set(whole),
    axNodes: countNodes(capture),
  };
  const delta = newLines(lines, base.lines);
  return delta.added.length || delta.removed ? delta : newLines(whole, base.whole);
}
