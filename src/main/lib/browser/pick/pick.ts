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
import { type ElementDetails, elementDetails, OBJECT_GROUP, type PickCdp } from './element-details';
import { PICK_MARK, PICK_MARKS_HIDE, PICK_MARKS_INSTALL, PICK_MARKS_REMOVE } from './pick-marks';
import { projectSourcePath } from './source-path';

export const MAX_PICKED = 10;

/** What a pick session needs from its page: the real page in the app, a fake in tests. */
export type PickTarget = {
  pageId: string;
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
  /** Runs `hide` around every other capture of the page; returns the unsubscribe. */
  hideDuringCaptures(hide: CaptureHider): () => void;
  /** The chat's folder, for mapping source files; null when the chat has none. */
  projectPath: string | null;
};

type Status = 'starting' | 'picking' | 'finishing' | 'ended';

const HIGHLIGHT = {
  showInfo: true,
  contentColor: { r: 37, g: 99, b: 235, a: 0.18 },
  paddingColor: { r: 37, g: 99, b: 235, a: 0.08 },
  borderColor: { r: 37, g: 99, b: 235, a: 0.9 },
  marginColor: { r: 245, g: 158, b: 11, a: 0.12 },
};

const PICKED_TEXT_MAX = 120;

type LayoutMetrics = { cssVisualViewport: { clientWidth: number; clientHeight: number } };
const inspectNodeRequested = z.object({ backendNodeId: z.number() });

function toPicked(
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
 * One run of the element picker on one page: Chromium's inspect mode with a numbered outline per
 * picked element. Clicks toggle elements (up to 10) and never reach the page.
 */
export class PickSession {
  private status: Status = 'starting';
  private readonly picked: number[] = [];
  private world: number | null = null;
  private toggling: Promise<void> = Promise.resolve();
  private readonly stops: Array<() => void> = [];
  private giveBack: (() => void) | null = null;
  /** enable() in flight or settled; teardown waits for it, then undoes it once it touched the page. */
  private enabling: Promise<void> | null = null;
  private touched = false;
  private finishing: Promise<void> | null = null;
  private closing: Promise<void> | null = null;

  /** `ready` settles once the chat's previous session is entirely off its page. */
  constructor(
    private readonly target: PickTarget,
    private readonly onChange: (state: BrowserPickState | null) => void,
    private readonly ready: Promise<void> = Promise.resolve(),
  ) {}

  /** Takes the page for the user at once, then waits for any agent action already running. */
  async start(): Promise<void> {
    await this.ready;
    if (this.status === 'ended') return;
    const { target } = this;
    this.giveBack = target.takeControl();
    this.stops.push(
      target.watchGone(() => void this.cancel()),
      target.cdp.on((method, params, sessionId) => this.onEvent(method, params, sessionId)),
      // Agent screenshots while picking leave the outlines out; Done hides them itself.
      target.hideDuringCaptures(async (hidden) => {
        if (this.status === 'picking') await this.inWorld(PICK_MARKS_HIDE(hidden), true);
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
    this.emit();
  }

  /** Ends picking and returns what was picked, in the order the user picked it. */
  done(): Promise<PickedElement[]> {
    if (this.status !== 'picking') return this.cancel().then(() => []);
    this.status = 'finishing';
    const result = this.toggling.then(() => this.collect()).finally(() => this.teardown());
    this.finishing = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Ends the session; settles once the page is back to how it was before the pick. */
  cancel(): Promise<void> {
    return this.finishing ?? this.teardown();
  }

  private async enable(): Promise<void> {
    if (this.status === 'ended') return;
    this.touched = true;
    const { cdp } = this.target;
    await cdp.send('DOM.enable');
    await cdp.send('Overlay.enable');
    const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>(
      'Page.getFrameTree',
    );
    const { executionContextId } = await cdp.send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId: frameTree.frame.id, worldName: 'frink-pick' },
    );
    this.world = executionContextId;
    await cdp.send('Runtime.evaluate', { expression: PICK_MARKS_INSTALL, contextId: this.world });
    await cdp.send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT });
  }

  private onEvent(method: string, params: CdpParams, sessionId?: string): void {
    if (sessionId) return;
    if (method === 'Overlay.inspectModeCanceled') void this.cancel();
    if (method !== 'Overlay.inspectNodeRequested') return;
    const parsed = inspectNodeRequested.safeParse(params);
    if (!parsed.success) return;
    const { backendNodeId } = parsed.data;
    this.toggling = this.toggling
      .then(() => this.toggle(backendNodeId))
      .catch((error) => log.info('[browser] pick toggle failed', error));
  }

  private async toggle(backendNodeId: number): Promise<void> {
    if (this.status !== 'picking') return;
    const at = this.picked.indexOf(backendNodeId);
    if (at >= 0) this.picked.splice(at, 1);
    else if (this.picked.length >= MAX_PICKED) return;
    else this.picked.push(backendNodeId);
    this.emit();
    await this.mark(backendNodeId, at < 0);
  }

  /** Draws or clears the outline; an element in a frame of its own simply goes unmarked. */
  private async mark(backendNodeId: number, on: boolean): Promise<void> {
    const { cdp } = this.target;
    const { object } = await cdp.send<{ object: { objectId?: string } }>('DOM.resolveNode', {
      backendNodeId,
      executionContextId: this.world,
      objectGroup: OBJECT_GROUP,
    });
    if (!object.objectId) return;
    await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: PICK_MARK,
      arguments: [{ value: on }],
    });
  }

  private async collect(): Promise<PickedElement[]> {
    const { cdp, projectPath } = this.target;
    if (this.picked.length === 0) return [];
    await cdp.send('Overlay.setInspectMode', { mode: 'none', highlightConfig: HIGHLIGHT });
    await cdp.send('Overlay.hideHighlight');
    // pushNodesByBackendIdsToFrontend needs the document node, and computed styles need CSS.
    await cdp.send('DOM.getDocument', { depth: 0 });
    await cdp.send('CSS.enable');
    const gathered = await Promise.all(this.picked.map((id) => elementDetails(cdp, id)));
    const details = gathered.filter((entry): entry is ElementDetails => entry !== null);
    const { cssVisualViewport } = await cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
    const viewport = {
      width: cssVisualViewport.clientWidth,
      height: cssVisualViewport.clientHeight,
    };
    const image = await this.captureWithoutMarks();
    const url = this.target.url();
    return details.map((entry) =>
      toPicked(entry, url, projectPath, image ? cropDataUrl(image, entry.box, viewport) : null),
    );
  }

  private async captureWithoutMarks(): Promise<EncodableImage | null> {
    await this.inWorld(PICK_MARKS_HIDE(true), true);
    try {
      return await this.target.capture();
    } catch (error) {
      log.info('[browser] pick capture failed', error);
      return null;
    }
  }

  private async inWorld(expression: string, awaitPromise = false): Promise<void> {
    if (this.world === null) return;
    await this.target.cdp.send('Runtime.evaluate', {
      expression,
      contextId: this.world,
      awaitPromise,
    });
  }

  /** Back to normal: picking UI gone, the domains it switched on off again, the page handed back. */
  private teardown(): Promise<void> {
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
      () => this.inWorld(PICK_MARKS_REMOVE),
      () => send('Runtime.releaseObjectGroup', { objectGroup: OBJECT_GROUP }),
      () => send('Overlay.disable'),
      () => send('CSS.disable'),
      () => send('DOM.disable'),
    ];
    for (const step of steps) await step().catch(() => undefined);
  }

  private emit(): void {
    if (this.status !== 'picking') return;
    this.onChange({ pageId: this.target.pageId, count: this.picked.length, max: MAX_PICKED });
  }
}
