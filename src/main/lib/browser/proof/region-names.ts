import type { BrowserCdp } from '../types';

type AxValue = { value?: unknown };
type AxNode = {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  backendDOMNodeId?: number;
};

// Roles that say nothing about what the user sees there.
const UNNAMED_ROLES: ReadonlySet<string> = new Set([
  'none',
  'presentation',
  'generic',
  'InlineTextBox',
  'LineBreak',
  'RootWebArea',
  'WebArea',
]);
const NAME_MAX = 60;
const MAX_DEPTH = 12;
const CDP_TIMEOUT_MS = 2_000;

/** `button "Save"`, or null for a node with no useful role or name. */
function nodeLabel(node: AxNode | undefined): string | null {
  if (!node || node.ignored) return null;
  const role = String(node.role?.value ?? '');
  const name = String(node.name?.value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || UNNAMED_ROLES.has(role)) return null;
  const shown = name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
  return `${role === 'StaticText' ? 'text' : role} "${shown}"`;
}

/** The hit element's own name, then its own text, then the closest named ancestor. */
function nearestLabel(nodes: readonly AxNode[], backendNodeId: number): string | null {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const hit = nodes.find((node) => node.backendDOMNodeId === backendNodeId);
  if (!hit) return null;
  const own = nodeLabel(hit);
  if (own) return own;
  for (const childId of hit.childIds ?? []) {
    const child = byId.get(childId);
    if (child?.role?.value === 'StaticText') return nodeLabel(child);
  }
  let node = hit.parentId ? byId.get(hit.parentId) : undefined;
  for (let depth = 0; node && depth < MAX_DEPTH; depth += 1) {
    const label = nodeLabel(node);
    if (label) return label;
    node = node.parentId ? byId.get(node.parentId) : undefined;
  }
  return null;
}

async function labelAt(cdp: Pick<BrowserCdp, 'send'>, x: number, y: number) {
  const hit = await cdp.send<{ backendNodeId: number }>(
    'DOM.getNodeForLocation',
    { x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: false },
    undefined,
    CDP_TIMEOUT_MS,
  );
  const { nodes } = await cdp.send<{ nodes: AxNode[] }>(
    'Accessibility.getPartialAXTree',
    { backendNodeId: hit.backendNodeId, fetchRelatives: true },
    undefined,
    CDP_TIMEOUT_MS,
  );
  return nearestLabel(nodes, hit.backendNodeId);
}

/** Names what sits at each viewport point (CSS px) by accessible role and name, e.g.
 * `button "Save"`. Page-derived: callers must wrap it as untrusted text. */
export async function nameRegionsAt(
  cdp: Pick<BrowserCdp, 'send'>,
  points: ReadonlyArray<{ x: number; y: number }>,
): Promise<Array<string | undefined>> {
  const names: Array<string | undefined> = [];
  for (const { x, y } of points) {
    names.push((await labelAt(cdp, x, y).catch(() => null)) ?? undefined);
  }
  return names;
}
