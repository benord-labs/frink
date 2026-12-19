import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import { z } from 'zod';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BrowserPickState, PickedElement } from '../../../../shared/types/browser';
import type { EncodableImage } from '../../chat-artifacts';
import type { CaptureHider } from '../control';
import { cleanPageText, wrapPageText } from '../safety';
import type { BrowserCdpListener, CdpParams } from '../types';
import { cropDataUrl } from './crop';
import {
  type ElementDetails,
  elementDetails,
  hoverLabel,
  OBJECT_GROUP,
  type PickCdp,
} from './element-details';
import {
  PICK_HOVER,
  PICK_LABEL,
  PICK_MARK,
  PICK_MARKS_HIDE,
  PICK_MARKS_INSTALL,
  PICK_MARKS_REMOVE,
  PICK_STEP,
  PICK_TARGET,
  PICK_UNHOVER,
} from './pick-marks';
import { projectSourcePath } from './source-path';

export const MAX_PICKED = 10;

/** What a pick session needs from its page: the real page in the app, a fake in tests. */
export type PickTarget = {
  pageId: string;
  /** The page's webContents id, which its keys arrive under. */
  contentsId: number;
  cdp: PickCdp & { on(fn: BrowserCdpListener): () => void };
  /** Runs `fn` once the page's queued agent actions have finished. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  url(): string;
  /** Gives the page to the user; the returned function gives it back. */
  takeControl(): () => void;
  /** Calls `gone` when the page navigates, crashes or closes; returns the unsubscribe. */
  watchGone(gone: () => void): () => void;
  /** One capture of the viewport with the agent's cursor and caption hidden. */
  capture(): Promise<EncodableImage>;
  /** The proof capture: after two frames, web fonts and a pause, with the viewport's CSS size. */
  captureSettled(): Promise<{ image: EncodableImage; cssWidth: number; cssHeight: number }>;
  /** Runs `hide` around every other capture of the page; returns the unsubscribe. */
  hideDuringCaptures(hide: CaptureHider): () => void;
  /** The chat's folder, for mapping source files; null when the chat has none. */
  projectPath: string | null;
  /** Gives the page keyboard focus, so the arrow keys, Enter and Esc reach the picker. */
  focus(): void;
  /** Calls `moved` with the pointer in CSS pixels as it moves over the page; returns the unsubscribe. */
  watchPointer(moved: (point: { x: number; y: number }) => void): () => void;
};

/** A key the picker answers while its page has focus. */
export type PickKey = 'ArrowUp' | 'ArrowDown' | 'Enter' | 'Escape';

type Status = 'starting' | 'picking' | 'finishing' | 'ended';

// Chromium finds the element under the pointer and draws nothing; the overlay draws it in words.
const HIGHLIGHT = { showInfo: false };
// Frink's world lives in the main frame only, so a part inside a frame gets Chromium's own box.
const FRAME_HIGHLIGHT = {
  showInfo: false,
  contentColor: { r: 37, g: 99, b: 235, a: 0.06 },
  borderColor: { r: 37, g: 99, b: 235, a: 0.6 },
};

const PICKED_TEXT_MAX = 120;

type LayoutMetrics = { cssVisualViewport: { clientWidth: number; clientHeight: number } };
const inspectNodeRequested = z.object({ backendNodeId: z.number() });
const nodeHighlightRequested = z.object({ nodeId: z.number() });
type RemoteObject = { result: { objectId?: string } };

export function toPicked(
  details: ElementDetails,
  url: string,
  projectPath: string | null,
  crop: string | null,
): PickedElement {
  const { source } = details;
  const file = source && projectPath ? projectSourcePath(source.file, projectPath) : null;
  return {
    id: randomUUID().slice(0, 8),
    label: details.label,
    url,
    selector: details.selector,
    tag: details.tag,
    // Page-written text goes into the user's message, so it is cleaned and the HTML delimited.
    text: cleanPageText(details.text, PICKED_TEXT_MAX),
    outerHtml: wrapPageText({
      text: details.outerHtml,
      origin: toOrigin(url) ?? url,
      kind: 'snapshot',
    }).text,
    rect: details.rect,
    components: details.components,
    source: file && source ? { file, line: source.line, approximate: source.approximate } : null,
    styles: details.styles,
    cropDataUrl: crop,
  };
}

/**
 * One run of the element picker on one page: Chromium's inspect mode with Frink's own hover label
 * and a numbered outline per picked part. Clicks toggle parts (up to 10) and never reach the page.
 */
export class PickSession {
  protected status: Status = 'starting';
  /** Gathered when clicked, while the part is on screen, so leaving the page loses nothing. */
  private readonly picked: Array<{ backendNodeId: number; element: PickedElement }> = [];
  protected world: number | null = null;
  /** Clicks, and an edit session's edits, run one after another on this chain. */
  protected toggling: Promise<void> = Promise.resolve();
  private readonly stops: Array<() => void> = [];
  private giveBack: (() => void) | null = null;
  /** enable() in flight or settled; teardown waits for it, then undoes it once it touched the page. */
  private enabling: Promise<void> | null = null;
  private touched = false;
  private finishing: Promise<void> | null = null;
  private closing: Promise<void> | null = null;
  /** Bumped by every hover and step, so a slow label never lands on a newer part. */
  private pointing = 0;
  private pointer: { x: number; y: number } | null = null;
  private framed = false;

  /** `ready` settles once the chat's previous session is entirely off its page. */
  constructor(
    protected readonly target: PickTarget,
    protected readonly onChange: (state: BrowserPickState | null) => void,
    private readonly onPicked: (picked: PickedElement[]) => void,
    private readonly ready: Promise<void> = Promise.resolve(),
  ) {}

  /** Takes the page for the user at once, then waits for any agent action already running. */
  async start(): Promise<void> {
    await this.ready;
    if (this.status === 'ended') return;
    const { target } = this;
    this.giveBack = target.takeControl();
    this.stops.push(
      target.watchGone(() => void this.finish()),
      target.cdp.on((method, params, sessionId) => this.onEvent(method, params, sessionId)),
      target.watchPointer((point) => {
        this.pointer = point;
      }),
      // Every capture of the page leaves the outlines out, a pick's own crop included.
      target.hideDuringCaptures(async (hidden) => {
        if (this.status !== 'ended') await this.inWorld(PICK_MARKS_HIDE(hidden), true);
      }),
    );
    this.enabling = target.exclusive(() => this.enable());
    try {
      await this.enabling;
    } catch (error) {
      await this.teardown();
      throw error;
    }
    if (this.status !== 'starting') return;
    this.status = 'picking';
    target.focus();
    this.emit();
  }

  /** Ends picking, handing over every part picked so far, in the order the user picked them.
   * Every way out comes here, so no exit throws picks away. */
  finish(): Promise<void> {
    if (this.status !== 'picking') return this.finishing ?? this.teardown();
    this.status = 'finishing';
    this.finishing = this.toggling.then(() => this.handOver()).finally(() => this.teardown());
    return this.finishing;
  }

  /** Runs once the last click has settled, before the page is restored. */
  protected async handOver(): Promise<void> {
    this.onPicked(this.picked.map(({ element }) => element));
  }

  /** Expressions run in Frink's world as the session starts. */
  protected worldScripts(): string[] {
    return [PICK_MARKS_INSTALL];
  }

  /** The picker's keys; false for any other key, which the page keeps. */
  key(key: PickKey): boolean {
    // A second Enter while the parts are handed over must not reach the page and submit a form.
    if (this.status === 'finishing') return true;
    if (this.status !== 'picking') return false;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      this.step(key === 'ArrowUp').catch((error) => log.info('[browser] pick step failed', error));
    } else void this.finish();
    return true;
  }

  private async enable(): Promise<void> {
    if (this.status === 'ended') return;
    this.touched = true;
    const { cdp } = this.target;
    await cdp.send('DOM.enable');
    await cdp.send('Overlay.enable');
    // Inspect mode reports hovered nodes only once the document is bound; styles need CSS.
    await cdp.send('DOM.getDocument', { depth: 0 });
    await cdp.send('CSS.enable');
    const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>(
      'Page.getFrameTree',
    );
    const { executionContextId } = await cdp.send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId: frameTree.frame.id, worldName: 'frink-pick' },
    );
    this.world = executionContextId;
    for (const expression of this.worldScripts()) {
      await cdp.send('Runtime.evaluate', { expression, contextId: this.world });
    }
    await cdp.send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT });
  }

  private onEvent(method: string, params: CdpParams, sessionId?: string): void {
    if (sessionId) return;
    if (method === 'Overlay.inspectModeCanceled') void this.finish();
    if (method === 'Overlay.nodeHighlightRequested') {
      const hovered = nodeHighlightRequested.safeParse(params);
      if (!hovered.success) return;
      this.hover(hovered.data.nodeId).catch((error) =>
        log.info('[browser] pick hover failed', error),
      );
    }
    if (method !== 'Overlay.inspectNodeRequested') return;
    const parsed = inspectNodeRequested.safeParse(params);
    if (!parsed.success) return;
    const { backendNodeId } = parsed.data;
    this.toggling = this.toggling
      .then(() => this.clicked(backendNodeId))
      .catch((error) => log.info('[browser] pick toggle failed', error));
  }

  private async hover(nodeId: number): Promise<void> {
    if (this.status !== 'picking') return;
    const turn = ++this.pointing;
    const objectId = await this.resolveInWorld({ nodeId }).catch(() => null);
    if (turn !== this.pointing) return;
    await this.frameHighlight(objectId ? null : nodeId);
    if (turn !== this.pointing) return;
    if (!objectId) return this.inWorld(PICK_UNHOVER);
    await this.callOn(objectId, PICK_HOVER);
    await this.labelPointed(turn, objectId);
  }

  /** The node as an object in Frink's world; throws for a node in another frame. */
  protected async resolveInWorld(node: { nodeId: number } | { backendNodeId: number }) {
    const { object } = await this.target.cdp.send<{ object: { objectId?: string } }>(
      'DOM.resolveNode',
      { ...node, executionContextId: this.world, objectGroup: OBJECT_GROUP },
    );
    return object.objectId ?? null;
  }

  /** Chromium's own box for a part in another frame; null takes it away. */
  private async frameHighlight(nodeId: number | null): Promise<void> {
    const { cdp } = this.target;
    if (nodeId !== null) {
      this.framed = true;
      await cdp.send('Overlay.highlightNode', { nodeId, highlightConfig: FRAME_HIGHLIGHT });
    } else if (this.framed) {
      this.framed = false;
      await cdp.send('Overlay.hideHighlight');
    }
  }

  /** ↑ picks the part around the one pointed at, ↓ goes back towards the pointer. */
  private async step(up: boolean): Promise<void> {
    const turn = ++this.pointing;
    if (this.world === null) return;
    const reply = await this.target.cdp.send<RemoteObject>('Runtime.evaluate', {
      expression: PICK_STEP(up, this.pointer),
      contextId: this.world,
      objectGroup: OBJECT_GROUP,
    });
    if (reply.result.objectId) await this.labelPointed(turn, reply.result.objectId);
  }

  private async labelPointed(turn: number, objectId: string): Promise<void> {
    const label = await hoverLabel(this.target.cdp, objectId);
    if (label && turn === this.pointing && this.status === 'picking') {
      await this.inWorld(PICK_LABEL(label));
    }
  }

  protected clicked(backendNodeId: number): Promise<void> {
    return this.toggle(backendNodeId);
  }

  private async toggle(backendNodeId: number): Promise<void> {
    if (this.status !== 'picking') return;
    const part = await this.steppedTo(backendNodeId);
    const at = this.picked.findIndex((entry) => entry.backendNodeId === part);
    if (at >= 0) {
      this.picked.splice(at, 1);
      this.emit();
      await this.mark(part, false);
      return;
    }
    if (this.picked.length >= MAX_PICKED) return;
    const element = await this.collect(part);
    if (!element || this.closing) return;
    this.picked.push({ backendNodeId: part, element });
    this.emit();
    await this.mark(part, true);
  }

  /** The part ↑ and ↓ stepped to from the clicked element, else the clicked element itself. */
  protected async steppedTo(backendNodeId: number): Promise<number> {
    const { cdp } = this.target;
    const objectId = await this.resolveInWorld({ backendNodeId }).catch(() => null);
    if (!objectId) return backendNodeId;
    const reply = await cdp.send<RemoteObject>('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: PICK_TARGET,
      objectGroup: OBJECT_GROUP,
    });
    if (!reply.result.objectId) return backendNodeId;
    const { node } = await cdp.send<{ node: { backendNodeId: number } }>('DOM.describeNode', {
      objectId: reply.result.objectId,
    });
    return node.backendNodeId;
  }

  /** Draws or clears the outline; an element in a frame of its own simply goes unmarked. */
  private async mark(backendNodeId: number, on: boolean): Promise<void> {
    const objectId = await this.resolveInWorld({ backendNodeId });
    if (objectId) await this.callOn(objectId, PICK_MARK, on);
  }

  private async callOn(objectId: string, functionDeclaration: string, value?: boolean) {
    await this.target.cdp.send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration,
      arguments: value === undefined ? [] : [{ value }],
    });
  }

  /** Everything about one part, read the moment it is clicked; null once it has left the page. */
  private async collect(backendNodeId: number): Promise<PickedElement | null> {
    const { cdp, projectPath } = this.target;
    const details = await elementDetails(cdp, backendNodeId);
    if (!details) return null;
    const { cssVisualViewport } = await cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
    const viewport = {
      width: cssVisualViewport.clientWidth,
      height: cssVisualViewport.clientHeight,
    };
    const image = await this.capture();
    const crop = image ? cropDataUrl(image, details.box, viewport) : null;
    return toPicked(details, this.target.url(), projectPath, crop);
  }

  private async capture(): Promise<EncodableImage | null> {
    try {
      return await this.target.capture();
    } catch (error) {
      log.info('[browser] pick capture failed', error);
      return null;
    }
  }

  protected async inWorld(expression: string, awaitPromise = false): Promise<void> {
    if (this.world === null) return;
    await this.target.cdp.send('Runtime.evaluate', {
      expression,
      contextId: this.world,
      awaitPromise,
    });
  }

  /** Back to normal: picking UI gone, the domains it switched on off again, the page handed back. */
  protected teardown(): Promise<void> {
    this.closing ??= this.shutdown();
    return this.closing;
  }

  private async shutdown(): Promise<void> {
    this.status = 'ended';
    for (const stop of this.stops.splice(0)) stop();
    this.giveBack?.();
    this.giveBack = null;
    this.onChange(null);
    await this.ready;
    // Whatever enable() got to before it settled or threw is switched off after it.
    await this.enabling?.catch(() => undefined);
    if (this.touched) await this.restorePage();
  }

  private async restorePage(): Promise<void> {
    const { cdp } = this.target;
    const send = async (method: string, params?: CdpParams): Promise<void> => {
      await cdp.send(method, params);
    };
    const steps: Array<() => Promise<void>> = [
      () => send('Overlay.setInspectMode', { mode: 'none', highlightConfig: HIGHLIGHT }),
      () => send('Overlay.hideHighlight'),
      () => this.inWorld(PICK_MARKS_REMOVE),
      () => send('Runtime.releaseObjectGroup', { objectGroup: OBJECT_GROUP }),
      () => send('Overlay.disable'),
      () => send('CSS.disable'),
      () => send('DOM.disable'),
    ];
    for (const step of steps) await step().catch(() => undefined);
  }

  protected emit(): void {
    if (this.status !== 'picking') return;
    this.onChange({ pageId: this.target.pageId, count: this.picked.length, max: MAX_PICKED });
  }
}
