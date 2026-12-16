// Ported from openclaw (MIT, Copyright (c) 2026 OpenClaw Foundation), extensions/browser/src/browser/cdp-role-snapshot*.ts.
import { z } from 'zod';
import { hiddenFrameSite } from '../../../../shared/lib/browser/origin';
import type { CdpValue } from '../types';
import type { BrowserCdp } from './cdp-session';
import { collectDomHints, type DomHint, type DomHints } from './dom-hints';
import { capSnapshot, type CappedSnapshot, linesToText } from './output';
import { type FrameOwner, type RefEntry, type RefTable, StaleRefError } from './ref-table';

type AxValue = { value?: CdpValue };
type AxNode = {
  nodeId: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: Array<{ name: string; value: AxValue }>;
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
};

/** Where a frame's nodes live: its session, its same-process frame id, and its iframe chain. */
type FrameContext = { sessionId?: string; frameId?: string; owner?: FrameOwner };

type FrameCapture = FrameContext & {
  nodes: AxNode[];
  hints: DomHints;
  /** Child frames by the backendNodeId of their <iframe> element; `otherSite` is not shown. */
  frames: Map<number, FrameCapture | { error: string } | { otherSite: string }>;
};

type SnapshotMode = 'compact' | 'interactive';

export type SnapshotOptions = {
  scopeRef?: string;
  interactiveOnly?: boolean;
  query?: string;
  /** Whether another site's frame has a grant of its own; without one it is never read. */
  mayReadFrame?: (origin: string) => Promise<boolean>;
};

export type PageSnapshot = CappedSnapshot & { axNodes: number };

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
const TEXT_INPUTS = new Set(['textbox', 'searchbox', 'spinbutton']);
// No 'focused': it moves on every click and would fill each action's delta.
const STATES = ['checked', 'disabled', 'expanded', 'pressed', 'selected'] as const;
const LABELS = new Map([
  ['RootWebArea', 'document'],
  ['StaticText', 'text'],
  ['Iframe', 'iframe'],
]);
const AX_SCALAR = z.union([z.string(), z.number(), z.boolean()]);
const AX_LEVEL = z.number();
const NAME_MAX = 100;
const VALUE_MAX = 200;
const CLICKABLE_TEXT_MAX = 80;
const MAX_FRAME_DEPTH = 4;
const MASKED_VALUE = '••••';

function axString(value: AxValue | undefined): string {
  const scalar = AX_SCALAR.safeParse(value?.value);
  return scalar.success ? String(scalar.data) : '';
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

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

type RenderState = { refs: RefTable; mode: SnapshotMode; lines: string[] };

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
function nodeName(render: FrameRender, node: AxNode, clickable: boolean): string {
  const own = clip(axString(node.name), NAME_MAX);
  if (own || !clickable) return own;
  return clip(descendantNames(render, node, isStaticText).join(' '), CLICKABLE_TEXT_MAX);
}

function viewNode(
  render: FrameRender,
  node: AxNode,
  mode: SnapshotMode,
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
    name: nodeName(render, node, clickable),
    wantsRef: backendId !== undefined && (clickable || isRefRole(role)),
    secret: hint?.secret === true,
  };
  const emitted =
    !isTransparent(node, view, parentName) && isEmitted(role, view.name, view.wantsRef, mode);
  return { ...view, emitted };
}

function valueSuffix(node: AxNode, view: NodeView): string {
  const value = clip(axString(node.value), VALUE_MAX);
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
  return `${'  '.repeat(depth)}- ${view.label}${name}${ref}${stateSuffix(node)}${valueSuffix(node, view)}`;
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
  const view = viewNode(render, node, state.mode, parentName);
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
  const target: Omit<RefEntry, 'ref'> = { backendNodeId, role, name };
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
): string[] {
  const state: RenderState = { refs, mode, lines: [] };
  renderFrameInto(capture, state, 0, rootBackendNodeId);
  return state.lines;
}

/** `loaderId` names one document of the frame; navigating to another changes it. */
type FrameInfo = { id: string; url?: string; loaderId?: string };
type FrameTree = { frame: FrameInfo; childFrames?: FrameTree[] };

function findFrame(tree: FrameTree, frameId: string): FrameInfo | null {
  if (tree.frame.id === frameId) return tree.frame;
  const inChildren = (tree.childFrames ?? []).map((child) => findFrame(child, frameId));
  return inChildren.find((frame) => frame !== null) ?? null;
}

async function frameInfo(cdp: BrowserCdp, frameId: string, sessionId?: string) {
  const { frameTree } = await cdp.send<{ frameTree: FrameTree }>(
    'Page.getFrameTree',
    {},
    sessionId,
  );
  return findFrame(frameTree, frameId);
}

type ChildFrame = FrameCapture | { otherSite: string };

async function captureChildFrame(
  run: CaptureRun,
  parent: FrameContext,
  iframeBackendId: number,
  depth: number,
): Promise<ChildFrame> {
  const { cdp } = run;
  const { node } = await cdp.send<{ node: { frameId?: string } }>(
    'DOM.describeNode',
    { backendNodeId: iframeBackendId },
    parent.sessionId,
  );
  if (!node.frameId) throw new Error('the frame has no document');
  const outOfProcess = cdp.frameSessions.get(node.frameId);
  const session = outOfProcess ?? parent.sessionId;
  const checked = await frameInfo(cdp, node.frameId, session);
  if (!checked?.url) throw new Error('its address is unknown');
  const otherSite = await hiddenFrameSite(checked.url, cdp.topOrigin, run.mayReadFrame);
  if (otherSite) return { otherSite };
  const child: FrameContext = outOfProcess
    ? {
        sessionId: outOfProcess,
        owner: { backendNodeId: iframeBackendId, sessionId: parent.sessionId, owner: parent.owner },
      }
    : { sessionId: parent.sessionId, frameId: node.frameId, owner: parent.owner };
  const capture = await captureFrameAt(run, child, depth + 1);
  // The check covers only the document it saw; a frame that navigated meanwhile is not shown.
  const now = await frameInfo(cdp, node.frameId, session);
  if (now?.loaderId !== checked.loaderId || now?.url !== checked.url)
    throw new Error('it navigated while it was read');
  return capture;
}

/** One snapshot's reads: DOM hints once per session, and the frame grant check. */
type CaptureRun = {
  cdp: BrowserCdp;
  hints: Map<string, Promise<DomHints>>;
  mayReadFrame?: (origin: string) => Promise<boolean>;
};

async function captureFrameAt(
  run: CaptureRun,
  ctx: FrameContext,
  depth: number,
): Promise<FrameCapture> {
  const { cdp } = run;
  const sessionKey = ctx.sessionId ?? 'main';
  // One DOMSnapshot covers every same-process document of a session.
  let hintsPromise = run.hints.get(sessionKey);
  if (!hintsPromise) {
    hintsPromise = collectDomHints((m, p, s) => cdp.send(m, p, s), ctx.sessionId);
    run.hints.set(sessionKey, hintsPromise);
  }
  const [{ nodes }, hints] = await Promise.all([
    cdp.send<{ nodes: AxNode[] }>(
      'Accessibility.getFullAXTree',
      ctx.frameId ? { frameId: ctx.frameId } : {},
      ctx.sessionId,
    ),
    hintsPromise,
  ]);
  const frames: FrameCapture['frames'] = new Map();
  if (depth < MAX_FRAME_DEPTH) {
    for (const node of nodes) {
      const backendId = node.backendDOMNodeId;
      if (axString(node.role) !== 'Iframe' || !backendId || hints.overlay.has(backendId)) continue;
      const child = await captureChildFrame(run, ctx, backendId, depth).catch((error) => ({
        error: error instanceof Error ? error.message : String(error),
      }));
      frames.set(backendId, child);
    }
  }
  return { ...ctx, nodes, hints, frames };
}

function countNodes(capture: FrameCapture): number {
  let total = capture.nodes.length;
  for (const child of capture.frames.values()) if ('nodes' in child) total += countNodes(child);
  return total;
}

/** Reads a frame's accessibility tree and DOM hints, recursing into its iframes, retrying once
 * when the page commits a new document meanwhile. */
async function captureStable(
  cdp: BrowserCdp,
  ctx: FrameContext,
  mayReadFrame?: SnapshotOptions['mayReadFrame'],
): Promise<FrameCapture> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const gen = cdp.navGen;
    const capture = await captureFrameAt({ cdp, hints: new Map(), mayReadFrame }, ctx, 0);
    if (cdp.navGen === gen) return capture;
  }
  throw new Error('The page kept navigating while it was read. Call browser_snapshot again.');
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
  const compact = renderCapture(capture, cdp.refs, 'compact', root);
  const axNodes = countNodes(capture);
  if (!scope) cdp.lastSnapshot = { lines: new Set(compact), axNodes };
  const interactive = () =>
    linesToText(renderCapture(capture, cdp.refs, 'interactive', root), 'interactive', opts.query);
  const capped = opts.interactiveOnly
    ? capSnapshot(interactive(), null)
    : capSnapshot(linesToText(compact, 'compact', opts.query), interactive);
  return { ...capped, mode: opts.interactiveOnly ? 'interactive' : capped.mode, axNodes };
}

/** Delta bases above this many accessibility nodes are skipped: re-reading them is too slow. */
const DELTA_MAX_AX_NODES = 2_000;

/** Lines new since the last unscoped snapshot, and how many went away; null without a base. */
export async function snapshotDelta(
  cdp: BrowserCdp,
  mayReadFrame?: SnapshotOptions['mayReadFrame'],
): Promise<{ added: string[]; removed: number } | null> {
  const base = cdp.lastSnapshot;
  if (!base || base.axNodes >= DELTA_MAX_AX_NODES) return null;
  const capture = await captureStable(cdp, {}, mayReadFrame);
  const lines = renderCapture(capture, cdp.refs, 'compact');
  const current = new Set(lines);
  cdp.lastSnapshot = { lines: current, axNodes: countNodes(capture) };
  let removed = 0;
  for (const line of base.lines) if (!current.has(line)) removed += 1;
  return { added: lines.filter((line) => !base.lines.has(line)), removed };
}
