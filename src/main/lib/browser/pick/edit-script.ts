import { WORDS_MAX } from '../../../../shared/lib/browser/edit-properties';

type PartEdit = {
  /** The page's own inline style to undo to, each longhand as the page last wrote it. */
  baseline: CSSStyleDeclaration;
  /** Longhand → the preview as the inline style reads it back, to tell it from a later page write. */
  shown: Map<string, string>;
  /** Each text node with the page's words from before the retype, and what was last written. */
  texts: Array<{ node: Text; original: string; written: string }> | null;
};

/**
 * Installs `globalThis.__frinkEdit` in Frink's isolated world: previews as inline `!important`
 * longhands and retyped words, each undone exactly. Sent as source text, so it declares all it uses.
 */
export function installPageEditor(wordsMax: number): boolean {
  // SAFETY: names the one global this world adds; nothing is read through it but that global.
  const scope = globalThis as typeof globalThis & { __frinkEdit?: object };
  if (scope.__frinkEdit) return true;
  const edits = new Map<HTMLElement | SVGElement, PartEdit>();
  const editOf = (el: HTMLElement | SVGElement): PartEdit => {
    const known = edits.get(el);
    if (known) return known;
    const baseline = document.createElement('div').style;
    baseline.cssText = el.style.cssText;
    const created = { baseline, shown: new Map<string, string>(), texts: null };
    edits.set(el, created);
    return created;
  };
  const holds = (el: HTMLElement | SVGElement, edit: PartEdit, longhand: string): boolean =>
    el.style.getPropertyPriority(longhand) === 'important' &&
    el.style.getPropertyValue(longhand) === edit.shown.get(longhand);
  // Adapted from an MIT-licensed project; its notice is in THIRD_PARTY_LICENSES.md.
  const longhandsOf = (property: string): string[] => {
    const scratch = document.createElement('div').style;
    scratch.setProperty(property, 'initial');
    return scratch.length > 0 ? Array.from(scratch) : [property];
  };
  // Puts the page's own declarations back over the undone longhands. A longhand the page wrote
  // since the preview began is the page's now, so it and every other page value outlive the replay.
  const restore = (el: HTMLElement | SVGElement, edit: PartEdit, undone: string[]): void => {
    const { baseline } = edit;
    const ours = undone.filter((longhand) => holds(el, edit, longhand));
    for (const longhand of undone) edit.shown.delete(longhand);
    for (const longhand of ours) el.style.removeProperty(longhand);
    const page = Array.from(el.style).map((longhand) => [
      longhand,
      el.style.getPropertyValue(longhand),
      el.style.getPropertyPriority(longhand),
    ]);
    for (const [, property = ''] of baseline.cssText.matchAll(/(?:^|;\s*)(-?-?[a-z][\w-]*):/gi)) {
      const value = baseline.getPropertyValue(property);
      if (!value || !longhandsOf(property).some((longhand) => ours.includes(longhand))) continue;
      el.style.setProperty(property, value, baseline.getPropertyPriority(property));
    }
    // Chromium reads a var() shorthand's longhands as empty; writing that back would delete them.
    for (const [longhand = '', value = '', priority] of page)
      if (value) el.style.setProperty(longhand, value, priority);
  };
  // Transitions jump to their end, so the page, and what is read back, show the change at once.
  const settle = (el: Element): void => {
    for (const motion of el.getAnimations()) if ('transitionProperty' in motion) motion.finish();
  };
  const restoreWords = (edit: PartEdit): void => {
    // Words the page has written since the retype are the page's own, so they stay.
    for (const { node, original, written } of edit.texts ?? []) {
      if (node.data === written) node.data = original;
    }
    edit.texts = null;
  };
  // Words already retyped stay retypable even when cleared to nothing.
  const wordsOf = (el: HTMLElement | SVGElement): string | null => {
    const typable =
      el instanceof HTMLElement &&
      !el.isContentEditable &&
      !['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(el.tagName) &&
      Array.from(el.childNodes).every(
        (node) => node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE,
      );
    const text = typable ? (el.textContent ?? '') : '';
    const kept = text.trim() !== '' || Boolean(edits.get(el)?.texts);
    return typable && kept && text.length <= wordsMax ? text : null;
  };
  /** Stops at the first visible-looking text, so a big container never builds its whole text. */
  const holdsText = (el: Element): boolean => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (walker.currentNode.textContent?.trim()) return true;
    return false;
  };
  const api = {
    read(el: HTMLElement | SVGElement, longhands: string[]) {
      const computed = getComputedStyle(el);
      const values: Record<string, string> = {};
      for (const longhand of longhands) values[longhand] = computed.getPropertyValue(longhand);
      return {
        values,
        display: computed.display,
        flexDirection: computed.flexDirection,
        hasText: holdsText(el),
        words: wordsOf(el),
        connected: el.isConnected,
      };
    },
    /** `longhands` null writes `value` as the part's words, keeping its very text nodes. False,
     * changing nothing, for a value the page would not take or words that can no longer change. */
    set(el: HTMLElement | SVGElement, longhands: string[] | null, value: string) {
      const usable = longhands
        ? longhands.every((longhand) => CSS.supports(longhand, value))
        : wordsOf(el) !== null;
      if (!usable) return false;
      const edit = editOf(el);
      if (!longhands) {
        const kept = (edit.texts ??= []);
        const nodes = Array.from(el.childNodes).filter(
          (node): node is Text => node instanceof Text,
        );
        nodes.forEach((node, index) => {
          let entry = kept.find((known) => known.node === node);
          if (!entry) kept.push((entry = { node, original: node.data, written: '' }));
          else if (entry.written !== node.data) entry.original = node.data;
          entry.written = node.data = index === 0 ? value : '';
        });
        return true;
      }
      for (const longhand of longhands) {
        // A longhand the page wrote since it was last taken is undone to what the page wrote.
        const page = el.style.getPropertyValue(longhand);
        if (!holds(el, edit, longhand) && page !== edit.baseline.getPropertyValue(longhand))
          edit.baseline.setProperty(longhand, page, el.style.getPropertyPriority(longhand));
        el.style.setProperty(longhand, value, 'important');
        edit.shown.set(longhand, el.style.getPropertyValue(longhand));
      }
      settle(el);
      return true;
    },
    revert(el: HTMLElement | SVGElement, longhands: string[] | null) {
      const edit = edits.get(el);
      if (!edit) return true;
      if (longhands) restore(el, edit, longhands);
      else restoreWords(edit);
      settle(el);
      if (edit.shown.size === 0 && !edit.texts) edits.delete(el);
      return true;
    },
    revertAll() {
      for (const [el, edit] of edits) {
        restore(el, edit, Array.from(edit.shown.keys()));
        restoreWords(edit);
        settle(el);
      }
      edits.clear();
      return true;
    },
    /** The union of the parts' boxes on screen, in viewport CSS px; null when none is on screen. */
    box(els: Element[]) {
      const shown = els
        .filter((el) => el.isConnected)
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0)
        .filter((r) => r.top < innerHeight && r.left < innerWidth);
      if (shown.length === 0) return null;
      const left = Math.min(...shown.map((r) => r.left));
      const top = Math.min(...shown.map((r) => r.top));
      const width = Math.max(...shown.map((r) => r.right)) - left;
      return { x: left, y: top, width, height: Math.max(...shown.map((r) => r.bottom)) - top };
    },
    reveal(el: Element) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      return true;
    },
    /** The theme the page shows: a dark or light class or data-theme, else its own color-scheme. */
    appearance() {
      const themeOf = (el: Element | null) => {
        if (el?.classList.contains('dark')) return 'dark';
        if (el?.classList.contains('light')) return 'light';
        return /\b(dark|light)\b/i.exec(el?.getAttribute('data-theme') ?? '')?.[1]?.toLowerCase();
      };
      const scheme = /^(?:only )?(light|dark)$/.exec(
        getComputedStyle(document.documentElement).colorScheme,
      )?.[1];
      return themeOf(document.documentElement) ?? themeOf(document.body) ?? scheme ?? null;
    },
    remove() {
      api.revertAll();
      delete scope.__frinkEdit;
      return true;
    },
  };
  scope.__frinkEdit = api;
  return true;
}

export const EDIT_INSTALL = `(${installPageEditor.toString()})(${WORDS_MAX})`;
/** `this` is the part; its computed longhands, layout and words. */
export const EDIT_READ =
  'function (longhands) { return globalThis.__frinkEdit.read(this, longhands); }';
export const EDIT_SET =
  'function (longhands, value) { return globalThis.__frinkEdit.set(this, longhands, value); }';
export const EDIT_REVERT =
  'function (longhands) { return globalThis.__frinkEdit.revert(this, longhands); }';
export const EDIT_REVEAL = 'function () { return globalThis.__frinkEdit.reveal(this); }';
/** Called in the world with the parts as arguments. */
export const EDIT_BOX = 'function (...els) { return globalThis.__frinkEdit.box(els); }';
export const EDIT_CONNECTED = 'function (...els) { return els.map((el) => el.isConnected); }';
export const EDIT_REVERT_ALL = 'globalThis.__frinkEdit?.revertAll()';
export const EDIT_APPEARANCE = 'function () { return globalThis.__frinkEdit.appearance(); }';
export const EDIT_REMOVE = 'globalThis.__frinkEdit?.remove()';
