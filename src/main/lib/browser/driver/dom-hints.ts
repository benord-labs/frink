import type { CdpParams } from '../types';

/** Elements carrying this attribute (Frink's in-page cursor, halo and caption) and their subtrees
 * never appear in snapshots. */
export const BROWSER_OVERLAY_ATTRIBUTE = 'data-frink-browser-overlay';

/** What one DOMSnapshot call says about an element beyond the accessibility tree. */
export type DomHint = {
  /** Has a click listener (including addEventListener) or is draggable. */
  clickable: boolean;
  /** Starts a `cursor: pointer` region. */
  pointer: boolean;
  /** A password, token, one-time-code or payment card field: its value is never shown. */
  secret: boolean;
};

export type DomHints = { byNode: Map<number, DomHint>; overlay: Set<number> };

type RareBoolean = { index: number[] };
type DocumentSnapshot = {
  nodes: {
    parentIndex?: number[];
    nodeType?: number[];
    backendNodeId?: number[];
    attributes?: number[][];
    isClickable?: RareBoolean;
  };
  layout: { nodeIndex: number[]; styles: number[][] };
};
type DomSnapshot = { documents: DocumentSnapshot[]; strings: string[] };

const ELEMENT_NODE = 1;
// The name test keeps a password masked after a "show password" toggle makes it type=text.
export const SECRET_AUTOCOMPLETE =
  /\b(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp(-month|-year)?)\b/;
// Whole password words match even run together (`newpassword`); shorter ones need a word boundary.
export const SECRET_NAME =
  /(password|passwd|passphrase)(?!less)|(^|[^a-z])(otp|cvc|cvv|card-?number|cc-?num|pass(code)?|pwd|secret|token|api-?key)([^a-z]|$)/i;
/** Where a camelCase name starts a new word; the name test sees `newPassword` as `new-Password`. */
export const NAME_WORD_START = /([a-z\d])([A-Z])/g;
/** Where a word follows an acronym: `userIDPassword` reads as `user-ID-Password`. */
export const ACRONYM_WORD_START = /([A-Z])([A-Z][a-z])/g;

/** Field name and id with each word part (camelCase, snake_case, kebab-case) split by a dash. */
function nameWords(name: string): string {
  return name
    .replace(NAME_WORD_START, '$1-$2')
    .replace(ACRONYM_WORD_START, '$1-$2')
    .replaceAll('_', '-');
}

function attributesOf(raw: number[] | undefined, strings: string[]): Map<string, string> {
  const attributes = new Map<string, string>();
  for (let k = 0; raw && k + 1 < raw.length; k += 2) {
    attributes.set(strings[raw[k]] ?? '', strings[raw[k + 1]] ?? '');
  }
  return attributes;
}

export function isSecretField(attributes: ReadonlyMap<string, string>): boolean {
  if (attributes.get('type')?.toLowerCase() === 'password') return true;
  if (SECRET_AUTOCOMPLETE.test(attributes.get('autocomplete')?.toLowerCase() ?? '')) return true;
  const name = `${attributes.get('name') ?? ''} ${attributes.get('id') ?? ''}`;
  return SECRET_NAME.test(nameWords(name));
}

function pointerNodes(doc: DocumentSnapshot, strings: string[]): Set<number> {
  const pointer = new Set<number>();
  doc.layout.nodeIndex.forEach((nodeIndex, i) => {
    const cursor = doc.layout.styles[i]?.[0];
    if (cursor !== undefined && strings[cursor] === 'pointer') pointer.add(nodeIndex);
  });
  return pointer;
}

type DocumentScan = {
  clickable: Set<number>;
  pointer: Set<number>;
  overlay: Set<number>;
};

function elementHint(
  scan: DocumentScan,
  i: number,
  parent: number,
  attrs: Map<string, string>,
): DomHint | null {
  const hint: DomHint = {
    clickable: scan.clickable.has(i) || attrs.get('draggable') === 'true',
    pointer: scan.pointer.has(i) && !scan.pointer.has(parent),
    secret: isSecretField(attrs),
  };
  return hint.clickable || hint.pointer || hint.secret ? hint : null;
}

function addDocumentHints(doc: DocumentSnapshot, strings: string[], hints: DomHints): void {
  const { parentIndex = [], nodeType = [], backendNodeId = [], attributes = [] } = doc.nodes;
  const scan: DocumentScan = {
    clickable: new Set(doc.nodes.isClickable?.index ?? []),
    pointer: pointerNodes(doc, strings),
    overlay: new Set(),
  };
  // Nodes come in document order, so a parent is always seen before its children.
  backendNodeId.forEach((backendId, i) => {
    const parent = parentIndex[i] ?? -1;
    const attrs = attributesOf(attributes[i], strings);
    if (scan.overlay.has(parent) || attrs.has(BROWSER_OVERLAY_ATTRIBUTE)) {
      scan.overlay.add(i);
      hints.overlay.add(backendId);
      return;
    }
    const hint = nodeType[i] === ELEMENT_NODE ? elementHint(scan, i, parent, attrs) : null;
    if (hint) hints.byNode.set(backendId, hint);
  });
}

/** Hints for every document of a session's renderer (the main frame and same-process iframes). */
function parseDomHints(snapshot: DomSnapshot): DomHints {
  const hints: DomHints = { byNode: new Map(), overlay: new Set() };
  for (const doc of snapshot.documents) addDocumentHints(doc, snapshot.strings, hints);
  return hints;
}

type Send = <T>(method: string, params: CdpParams, sessionId?: string) => Promise<T>;

export async function collectDomHints(send: Send, sessionId?: string): Promise<DomHints> {
  const snapshot = await send<DomSnapshot>(
    'DOMSnapshot.captureSnapshot',
    { computedStyles: ['cursor'] },
    sessionId,
  );
  return parseDomHints(snapshot);
}
