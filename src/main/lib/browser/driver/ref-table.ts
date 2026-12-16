/** The iframe element that hosts an out-of-process frame, in its parent's session. */
export type FrameOwner = { backendNodeId: number; sessionId?: string; owner?: FrameOwner };

/** Where a snapshot ref points. */
export type RefEntry = {
  ref: string;
  backendNodeId: number;
  /** The CDP session of the node's frame; undefined for the page itself. */
  sessionId?: string;
  /** A same-process child frame; undefined for the session's own main frame. */
  frameId?: string;
  /** Set for nodes inside out-of-process iframes, to offset their coordinates. */
  owner?: FrameOwner;
  role: string;
  name: string;
};

export class StaleRefError extends Error {
  constructor(
    readonly ref: string,
    reason: string,
  ) {
    super(`Ref ${ref} is stale: ${reason}. Call browser_snapshot and use its refs.`);
    this.name = 'StaleRefError';
  }
}

function refKey(sessionId: string | undefined, backendNodeId: number): string {
  return `${sessionId ?? 'main'}:${backendNodeId}`;
}

// One counter for every page: a ref from another page, or from before a discarded page was
// restored, can never name a node here.
let nextRef = 1;

/** Refs are `e<N>`, never reused, so an old ref cannot silently point at a node of a new
 * document (Chromium may reuse backendNodeIds across a navigation). */
export class RefTable {
  private document = 0;
  /** Every ref this page handed out, with the document it belonged to. */
  private readonly issued = new Map<string, number>();
  private readonly byKey = new Map<string, string>();
  private readonly entries = new Map<string, RefEntry>();
  private readonly droppedWithFrame = new Set<string>();

  assign(target: Omit<RefEntry, 'ref'>): string {
    const key = refKey(target.sessionId, target.backendNodeId);
    let ref = this.byKey.get(key);
    if (!ref) {
      ref = `e${nextRef++}`;
      this.byKey.set(key, ref);
      this.issued.set(ref, this.document);
    }
    this.entries.set(ref, { ...target, ref });
    return ref;
  }

  resolve(ref: string): RefEntry {
    const entry = this.entries.get(ref);
    if (entry) return entry;
    const document = this.issued.get(ref);
    if (document === undefined)
      throw new StaleRefError(ref, 'no snapshot of this page gave it out');
    if (document < this.document) throw new StaleRefError(ref, 'the page navigated');
    if (this.droppedWithFrame.has(ref)) throw new StaleRefError(ref, 'its frame reloaded');
    throw new StaleRefError(ref, 'the element is no longer on the page');
  }

  /** The main frame committed a new document: every ref is stale. */
  clear(): void {
    this.byKey.clear();
    this.entries.clear();
    this.droppedWithFrame.clear();
    this.document += 1;
  }

  /** An out-of-process iframe's session went away with its refs. */
  dropSession(sessionId: string): void {
    for (const [ref, entry] of this.entries) {
      const inFrame = entry.sessionId === sessionId || ownedBySession(entry.owner, sessionId);
      if (!inFrame) continue;
      this.entries.delete(ref);
      this.byKey.delete(refKey(entry.sessionId, entry.backendNodeId));
      this.droppedWithFrame.add(ref);
    }
  }
}

function ownedBySession(owner: FrameOwner | undefined, sessionId: string): boolean {
  for (let o = owner; o; o = o.owner) if (o.sessionId === sessionId) return true;
  return false;
}
