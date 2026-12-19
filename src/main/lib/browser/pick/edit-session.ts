import log from 'electron-log';
import { z } from 'zod';
import {
  type BrowserEditOp,
  EDIT_ENDED,
  EDIT_LONGHANDS,
  EDIT_PROPERTIES,
  type EditProperty,
  formatEditValue,
  WORDS_MAX,
} from '../../../../shared/lib/browser/edit-properties';
import type {
  BrowserEditChange,
  BrowserEditHandoff,
  BrowserEditPart,
  BrowserEditState,
  BrowserPickState,
  PickedElement,
  ViewRect,
} from '../../../../shared/types/browser';
import type { EncodableImage } from '../../chat-artifacts';
import { cleanApprovedText } from '../safety';
import type { CdpValue } from '../types';
import { cropDataUrl } from './crop';
import {
  EDIT_APPEARANCE,
  EDIT_BOX,
  EDIT_CONNECTED,
  EDIT_INSTALL,
  EDIT_READ,
  EDIT_REMOVE,
  EDIT_REVEAL,
  EDIT_REVERT,
  EDIT_REVERT_ALL,
  EDIT_SET,
} from './edit-script';
import { elementDetails } from './element-details';
import { MAX_PICKED, type PickKey, PickSession, type PickTarget, toPicked } from './pick';
import { PICK_MARK, PICK_MARKS_PLAIN } from './pick-marks';
import { captureMainMessage } from '../../sentry/init';

type Part = Omit<BrowserEditPart, 'number' | 'label' | 'source'> & {
  backendNodeId: number;
  /** The part as an object in Frink's world, held for the whole session. */
  objectId: string;
  element: PickedElement;
};
type Change = { part: Part; property: EditProperty; before: string[]; after: string };
type Frame = { image: EncodableImage; cssWidth: number; cssHeight: number };
type CallReply = { result: { value?: unknown }; exceptionDetails?: unknown };
type Arg = { value: CdpValue } | { objectId: string };

/** A page that navigated or closed took its previews with it; any other failure may leave them on. */
const PAGE_GONE = /cannot find context|closed|destroyed/i;

/** Whether an undo may have left previews on the page: it threw there, or failed for a reason other
 * than the page going away. CDP sends reject with an Error. */
export function previewsMayRemain(outcome: CallReply | Error): boolean {
  if (outcome instanceof Error) return !PAGE_GONE.test(outcome.message);
  return outcome.exceptionDetails !== undefined;
}
const values = (...items: CdpValue[]): Arg[] => items.map((value) => ({ value }));
const objects = (parts: Part[]): Arg[] => parts.map(({ objectId }) => ({ objectId }));
type LayoutMetrics = { cssVisualViewport: { clientWidth: number; clientHeight: number } };

const readingSchema = z.object({
  values: z.record(z.string(), z.string().max(120)),
  display: z.string(),
  flexDirection: z.string(),
  hasText: z.boolean(),
  words: z.string().max(WORDS_MAX).nullable(),
  connected: z.boolean(),
});
/** Page-editor calls that only confirm they ran. */
const done = z.boolean();
const appearanceSchema = z.enum(['light', 'dark']).nullable();
const rectSchema = z
  .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
  .nullable();
/** The before and after pictures show at least this much of the page around the change. */
const MIN_CROP = { width: 240, height: 120 };

function layoutOf(display: string, direction: string): Part['layout'] {
  if (display.includes('grid')) return 'grid';
  if (!display.includes('flex')) return 'other';
  return direction.startsWith('column') ? 'flex-column' : 'flex-row';
}

function sourceOf({ components, source }: PickedElement): string | null {
  if (!source) return null;
  const file = `${source.file}${source.line ? `:${source.approximate ? '≈' : ''}${source.line}` : ''}`;
  return components[0] ? `${components[0]} · ${file}` : file;
}

const sameValues = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value, at) => value === b[at]);

/** The union of `boxes`, grown to at least MIN_CROP around its centre and kept in the viewport. */
function cropBox(boxes: Array<ViewRect | null>, viewport: { width: number; height: number }) {
  const known = boxes.filter((box): box is ViewRect => box !== null);
  if (known.length === 0) return { x: 0, y: 0, ...viewport };
  const left = Math.min(...known.map((box) => box.x));
  const top = Math.min(...known.map((box) => box.y));
  const right = Math.max(...known.map((box) => box.x + box.width));
  const bottom = Math.max(...known.map((box) => box.y + box.height));
  const width = Math.min(viewport.width, Math.max(right - left, MIN_CROP.width));
  const height = Math.min(viewport.height, Math.max(bottom - top, MIN_CROP.height));
  const x = Math.max(0, Math.min((left + right - width) / 2, viewport.width - width));
  const y = Math.max(0, Math.min((top + bottom - height) / 2, viewport.height - height));
  return { x, y, width, height };
}

/** A frame's JPEG crop as a data URL; null rather than a throw once the previews are gone. */
function cropFrame(frame: Frame, region: ViewRect): string | null {
  try {
    return cropDataUrl(frame.image, region, { width: frame.cssWidth, height: frame.cssHeight });
  } catch (error) {
    log.info('[browser] edit crop failed', error);
    return null;
  }
}

/** Edit mode on one page: a click selects one part, the inspector previews changes to it, and
 * Apply hands them all to the chat. Edits share the clicks' chain, so they never race a selection. */
export class EditSession extends PickSession {
  /** Changed parts and the selected one, in the order first selected: the outlines' order. */
  private readonly parts: Part[] = [];
  private selected: Part | null = null;
  private readonly changes = new Map<string, Change>();
  /** Sets queued but not yet run, by part and property; a newer value replaces a waiting one. */
  private readonly waiting = new Map<string, { value: string; step: Promise<void> }>();
  private confirmingLeave = false;
  private notice: BrowserEditState['notice'] = null;
  private applied = false;

  constructor(
    target: PickTarget,
    onChange: (state: BrowserPickState | null) => void,
    private readonly onLost: (changes: number) => void,
    ready?: Promise<void>,
  ) {
    super(target, onChange, () => undefined, ready);
  }

  /** One request from the inspector or the strip; Apply returns what goes to the chat. */
  change(op: BrowserEditOp): Promise<BrowserEditHandoff | null> {
    if (op.op === 'set') return this.set(op.part, op.property, op.value).then(() => null);
    // A later set must not jump ahead of this op by joining a set queued before it.
    this.waiting.clear();
    return this.run(async () => {
      if (op.op === 'apply') return this.apply();
      if (op.op === 'undo') await this.undo(op.changeId);
      else if (op.op === 'undoAll') await this.undoAll();
      else if (op.op === 'stay') this.confirmingLeave = false;
      else this.leave(op.discard);
      await this.publish();
      return null;
    });
  }

  override key(key: PickKey): boolean {
    if (this.status !== 'picking' || key === 'ArrowUp' || key === 'ArrowDown')
      return super.key(key);
    if (key !== 'Escape') return true;
    const op: BrowserEditOp = this.confirmingLeave
      ? { op: 'stay' }
      : { op: 'leave', discard: false };
    this.change(op).catch(() => undefined);
    return true;
  }

  protected override worldScripts(): string[] {
    return [...super.worldScripts(), PICK_MARKS_PLAIN, EDIT_INSTALL];
  }

  /** Every exit but Apply lands here once the chain is empty. Changes still pending were not undone
   * by the user (Undo and leave clears them first), so losing them is said aloud. */
  protected override async handOver(): Promise<void> {
    if (this.changes.size > 0 && !this.applied) this.onLost(this.changes.size);
    await this.undoInPage(EDIT_REMOVE, 'remove');
  }

  /** Undoes previews in the page; true once undone. A failure that may leave them on is reported,
   * since the user would otherwise never know. */
  private async undoInPage(expression: string, step: 'revert' | 'remove'): Promise<boolean> {
    if (this.world === null) return true;
    const outcome = await this.target.cdp
      .send<CallReply>('Runtime.evaluate', { expression, contextId: this.world })
      .catch((error: Error) => error);
    if (previewsMayRemain(outcome)) {
      captureMainMessage(`Page edit could not ${step} its previews`, 'warning', {
        surface: 'browser-page-edit',
        step,
      });
    }
    return !(outcome instanceof Error) && outcome.exceptionDetails === undefined;
  }

  /** Selects one part; clicking a part already in the list selects it again. */
  protected override async clicked(backendNodeId: number): Promise<void> {
    if (this.status !== 'picking') return;
    const node = await this.steppedTo(backendNodeId);
    const objectId = await this.resolveInWorld({ backendNodeId: node }).catch(() => null);
    this.confirmingLeave = false;
    this.notice = null;
    const known = this.parts.find((part) => part.backendNodeId === node);
    if (!objectId) this.notice = 'framed';
    else if (known) await this.select(known);
    else if (this.changedParts().length >= MAX_PICKED) this.notice = 'limit';
    else await this.add(node, objectId);
    await this.publish();
  }

  protected override emit(): void {
    if (this.status !== 'picking') return;
    const { selected } = this;
    this.onChange({
      pageId: this.target.pageId,
      count: this.changedParts().length,
      max: MAX_PICKED,
      edit: {
        selected: selected && {
          id: selected.id,
          number: this.numberOf(selected),
          label: selected.element.label,
          source: sourceOf(selected.element),
          values: selected.values,
          layout: selected.layout,
          hasText: selected.hasText,
          gone: selected.gone,
        },
        changes: this.changeList(this.numberOf),
        confirmingLeave: this.confirmingLeave,
        notice: this.notice,
      },
    });
  }

  private run<T>(op: () => Promise<T>): Promise<T> {
    const step = this.toggling.then(() => {
      if (this.status !== 'picking') throw new Error(EDIT_ENDED);
      return op();
    });
    this.toggling = step.then(
      () => undefined,
      (error) => log.info('[browser] edit failed', error),
    );
    return step;
  }

  private set(partId: string, property: EditProperty, value: string): Promise<void> {
    const key = `${partId}:${property}`;
    const queued = this.waiting.get(key);
    if (queued) {
      queued.value = value;
      return queued.step;
    }
    const entry = { value, step: Promise.resolve() };
    this.waiting.set(key, entry);
    entry.step = this.run(async () => {
      if (this.waiting.get(key) === entry) this.waiting.delete(key);
      await this.write(partId, property, entry.value);
    });
    return entry.step;
  }

  private async write(partId: string, property: EditProperty, value: string): Promise<void> {
    const part = this.parts.find((candidate) => candidate.id === partId);
    const key = `${partId}:${property}`;
    const kept = this.changes.get(key)?.before;
    // A first change starts from what the page shows now, not from the last reading.
    if (part && !kept) await this.refresh(part);
    // Words that can't be retyped have no value to start from; a part off the page says so.
    if (!part?.values[property] || part.gone) return this.publish();
    const longhands = property === 'words' ? null : EDIT_PROPERTIES[property].css;
    const before = kept ?? part.values[property] ?? [];
    // A value the page would not take is never recorded, so the message only asks for what showed.
    if (!(await this.call(done, EDIT_SET, part.objectId, values(longhands, value)))) return;
    await this.refresh(part);
    if (sameValues(part.values[property] ?? [], before)) {
      await this.call(done, EDIT_REVERT, part.objectId, values(longhands));
      this.changes.delete(key);
      await this.refresh(part);
    } else this.changes.set(key, { part, property, before, after: value });
    this.notice = null;
    await this.publish();
  }

  private async undo(changeId: string): Promise<void> {
    const change = this.changes.get(changeId);
    if (!change) return;
    const { css } = EDIT_PROPERTIES[change.property];
    await this.call(
      done,
      EDIT_REVERT,
      change.part.objectId,
      values(change.property === 'words' ? null : css),
    );
    this.changes.delete(changeId);
    await this.refresh(change.part);
    await this.prune(change.part);
  }

  private async undoAll(): Promise<void> {
    // A page whose own script broke the undo keeps its changes listed, and the user is told why.
    if (!(await this.undoInPage(EDIT_REVERT_ALL, 'revert'))) {
      this.notice = 'stuck';
      return;
    }
    this.changes.clear();
    for (const part of [...this.parts]) await this.prune(part);
    if (this.selected) await this.refresh(this.selected);
  }

  /** With changes and no `discard`, asks first; the strip and Esc confirm. */
  private leave(discard: boolean): void {
    if (this.changes.size > 0 && !discard) {
      this.confirmingLeave = true;
      return;
    }
    // handOver removes the previews once this step is off the chain.
    this.changes.clear();
    void this.finish();
  }

  private async add(backendNodeId: number, objectId: string): Promise<void> {
    const details = await elementDetails(this.target.cdp, backendNodeId);
    if (!details) return;
    const element = toPicked(details, this.target.url(), this.target.projectPath, null);
    const part: Part = {
      id: element.id,
      backendNodeId,
      objectId,
      element,
      values: {},
      layout: 'other',
      hasText: false,
      gone: false,
    };
    await this.refresh(part);
    // Outlined first, so a part whose outline failed never takes a number.
    if (!(await this.call(done, PICK_MARK, objectId, values(true)))) return;
    this.parts.push(part);
    await this.select(part);
  }

  private async select(part: Part): Promise<void> {
    const previous = this.selected;
    this.selected = part;
    if (previous && previous !== part) await this.prune(previous);
    await this.refresh(part);
  }

  /** Forgets a part that is neither selected nor changed, and takes its outline away. */
  private async prune(part: Part): Promise<void> {
    if (part === this.selected || this.changedParts().includes(part)) return;
    this.parts.splice(this.parts.indexOf(part), 1);
    await this.call(done, PICK_MARK, part.objectId, values(false)).catch(() => undefined);
  }

  private async refresh(part: Part): Promise<void> {
    const reading = await this.call(
      readingSchema,
      EDIT_READ,
      part.objectId,
      values(EDIT_LONGHANDS),
    );
    // A part off the page computes nothing, so it keeps what it last showed.
    part.gone = !reading.connected;
    if (part.gone) return;
    const shown: Part['values'] = {};
    for (const [name, spec] of Object.entries(EDIT_PROPERTIES)) {
      // SAFETY: the keys of EDIT_PROPERTIES are its properties.
      const property = name as EditProperty;
      shown[property] = spec.css.map((css) => formatEditValue(property, reading.values[css] ?? ''));
    }
    if (reading.words === null) delete shown.words;
    else shown.words = [reading.words];
    Object.assign(part, {
      values: shown,
      layout: layoutOf(reading.display, reading.flexDirection),
      hasText: reading.hasText,
    });
  }

  /** Marks parts a hot update replaced, then publishes. */
  private async publish(): Promise<void> {
    const connected = await this.call(
      z.array(z.boolean()),
      EDIT_CONNECTED,
      null,
      objects(this.parts),
    );
    this.parts.forEach((part, at) => {
      part.gone = connected[at] === false;
    });
    this.emit();
  }

  /**
   * Takes the after picture, then removes the previews and takes the before picture. A failure
   * before the previews go leaves the session as it was, so Apply can be tried again.
   */
  private async apply(): Promise<BrowserEditHandoff> {
    const changed = this.changedParts();
    if (changed.length === 0) throw new Error('There are no changes to send.');
    const { cssVisualViewport: css } =
      await this.target.cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
    const viewport = { width: css.clientWidth, height: css.clientHeight };
    let shown = await this.box(changed);
    const last = changed.at(-1);
    if (!shown && last) {
      await this.call(done, EDIT_REVEAL, last.objectId);
      shown = await this.box(changed);
    }
    const after = await this.settled();
    // From here on nothing throws: the previews are gone, so the hand-off is the only copy.
    this.applied = true;
    const reverted = await this.undoInPage(EDIT_REVERT_ALL, 'revert');
    // A before picture with the previews still on would only show the after again.
    const taken = reverted ? await this.settled() : null;
    // Reading the parts fails once the page has navigated, so that picture may show another page.
    const now = await this.box(changed).catch(() => undefined);
    const before = now === undefined ? null : taken;
    const region = cropBox([shown, now ?? null], viewport);
    const crop = (frame: Frame | null) => (frame ? cropFrame(frame, region) : null);
    const numberOf = (part: Part) => changed.indexOf(part) + 1;
    // Retyped words go exactly as typed, unless page text in them forges a marker or model token.
    const changes = this.changeList(numberOf).map((change) =>
      change.property === 'words' ? { ...change, after: cleanApprovedText(change.after) } : change,
    );
    const appearance = await this.call(appearanceSchema, EDIT_APPEARANCE, null).catch(() => null);
    const handoff: BrowserEditHandoff = {
      parts: changed.map((part) => ({
        element: part.element,
        changes: changes.filter((change) => change.part === numberOf(part)),
      })),
      before: crop(before),
      after: crop(after),
      viewport,
      appearance,
    };
    await this.undoInPage(EDIT_REMOVE, 'remove');
    void this.teardown();
    return handoff;
  }

  private async settled(): Promise<Frame | null> {
    try {
      return await this.target.captureSettled();
    } catch (error) {
      log.info('[browser] edit capture failed', error);
      return null;
    }
  }

  private async box(parts: Part[]): Promise<ViewRect | null> {
    return this.call(rectSchema, EDIT_BOX, null, objects(parts));
  }

  private changedParts(): Part[] {
    const changed = new Set([...this.changes.values()].map((change) => change.part));
    return this.parts.filter((part) => changed.has(part));
  }

  private readonly numberOf = (part: Part) => this.parts.indexOf(part) + 1;

  /** The changes with each part's number worked out from the current order. */
  private changeList(numberOf = this.numberOf): BrowserEditChange[] {
    return [...this.changes.entries()]
      .map(([id, { part, property, before, after }]) => ({
        id,
        part: numberOf(part),
        label: part.element.label,
        property,
        before,
        after,
        gone: part.gone,
      }))
      .sort((a, b) => a.part - b.part);
  }

  /** Calls `fn` on a part, or in Frink's world when `on` is null, and parses its result. Values
   * travel as arguments, never inside the source text. */
  private async call<T>(schema: z.ZodType<T>, fn: string, on: string | null, args: Arg[] = []) {
    const reply = await this.target.cdp.send<CallReply>('Runtime.callFunctionOn', {
      functionDeclaration: fn,
      ...(on === null ? { executionContextId: this.world } : { objectId: on }),
      arguments: args,
      returnByValue: true,
    });
    if (reply.exceptionDetails) throw new Error('The page editor could not do that.');
    return schema.parse(reply.result.value);
  }
}
