// @vitest-environment happy-dom
import { runInThisContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORDS_MAX } from '../../../../shared/lib/browser/edit-properties';
import { EDIT_INSTALL, EDIT_REMOVE, installPageEditor } from './edit-script';

type Editor = {
  read(el: Element, longhands: string[]): { words: string | null };
  set(el: Element, longhands: string[] | null, value: string): boolean;
  revert(el: Element, longhands: string[] | null): boolean;
  revertAll(): boolean;
  box(els: Element[]): { x: number; y: number; width: number; height: number } | null;
  appearance(): string | null;
};

declare global {
  var __frinkEdit: Editor | undefined;
}

function editor(): Editor {
  if (!globalThis.__frinkEdit) throw new Error('the editor is not installed');
  return globalThis.__frinkEdit;
}

function render(html: string): HTMLElement {
  document.body.innerHTML = html;
  const target = document.querySelector<HTMLElement>('[data-target]');
  if (!target) throw new Error('fixture has no [data-target]');
  return target;
}

const Y = { padding: ['padding-top', 'padding-bottom'], margin: ['margin-top', 'margin-bottom'] };
const X = { padding: ['padding-left', 'padding-right'], margin: ['margin-left', 'margin-right'] };

beforeEach(() => installPageEditor(WORDS_MAX));

afterEach(() => {
  runInThisContext(EDIT_REMOVE);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the page editor', () => {
  it.each(['padding', 'margin'] as const)(
    'undoing one %s change keeps the other side previewed, and the last puts back what the page wrote',
    (box) => {
      const el = render(`<div style="${box}: 8px 12px" data-target>x</div>`);
      const written = el.style.cssText;
      editor().set(el, Y[box], '20px');
      editor().set(el, X[box], '30px');
      editor().revert(el, Y[box]);
      expect(el.style.getPropertyValue(`${box}-top`)).toBe('8px');
      expect(el.style.getPropertyValue(`${box}-left`)).toBe('30px');
      expect(el.style.getPropertyPriority(`${box}-left`)).toBe('important');
      editor().revert(el, X[box]);
      expect(el.style.cssText).toBe(written);
    },
  );

  it('leaves a side the page wrote itself after the preview began', () => {
    const el = render('<div style="padding: 8px 12px" data-target>x</div>');
    editor().set(el, Y.padding, '20px');
    el.style.setProperty('padding-top', '5px', 'important');
    editor().revert(el, Y.padding);
    expect(el.style.getPropertyValue('padding-top')).toBe('5px');
    expect(el.style.getPropertyValue('padding-bottom')).toBe('8px');
  });

  it('undo leaves what the page wrote, before a longhand was previewed or over its preview', () => {
    const el = render('<div style="width: 100px; height: 100px" data-target>x</div>');
    editor().set(el, ['height'], '200px');
    el.style.setProperty('width', '150px');
    editor().set(el, ['width'], '250px');
    el.style.setProperty('height', '300px');
    editor().revert(el, ['width']);
    expect([el.style.width, el.style.height, el.style.getPropertyPriority('height')]).toEqual([
      '150px',
      '300px',
      '',
    ]);
    editor().set(el, ['height'], '220px');
    editor().revert(el, ['height']);
    expect(el.style.cssText).toBe('width: 150px; height: 300px;');
  });

  it('keeps the priority of a shorthand the page marked important', () => {
    const el = render('<div style="padding: 8px 12px !important" data-target>x</div>');
    editor().set(el, Y.padding, '20px');
    editor().revertAll();
    expect(el.style.getPropertyValue('padding-top')).toBe('8px');
    expect(el.style.getPropertyPriority('padding-top')).toBe('important');
  });

  it('offers the words only of a part that holds nothing but text', () => {
    const read = (html: string) => editor().read(render(html), []).words;
    expect(read('<button data-target>Start <!-- x -->trial</button>')).toBe('Start trial');
    expect(read('<p data-target>Hi <b>there</b></p>')).toBeNull();
    expect(read('<input data-target value="typed">')).toBeNull();
    expect(read('<div contenteditable="true" data-target>draft</div>')).toBeNull();
  });

  it('retypes words in the very text nodes a framework holds, and undo puts their words back', () => {
    const el = render('<button data-target>Start <!-- gap -->free trial</button>');
    const nodes = Array.from(el.childNodes);
    editor().set(el, null, 'Try it free');
    expect(el.textContent).toBe('Try it free');
    editor().set(el, null, '');
    expect(editor().read(el, []).words).toBe('');
    editor().revert(el, null);
    expect(Array.from(el.childNodes)).toEqual(nodes);
    expect(el.childNodes[0]).toBe(nodes[0]);
    expect(el.textContent).toBe('Start free trial');
  });

  it('leaves words the page wrote itself after the retype', () => {
    const el = render('<p data-target>£12 a month</p>');
    editor().set(el, null, '£10 a month');
    const [node] = Array.from(el.childNodes);
    if (!(node instanceof Text)) throw new Error('fixture has no text node');
    node.data = 'Sold out';
    editor().revert(el, null);
    expect(el.textContent).toBe('Sold out');
  });

  it('undoes words to what the page wrote between two retypes', () => {
    const el = render('<p data-target>£12 a month</p>');
    editor().set(el, null, '£10 a month');
    const [node] = Array.from(el.childNodes);
    if (!(node instanceof Text)) throw new Error('fixture has no text node');
    node.data = 'Sold out';
    editor().set(el, null, '£9 a month');
    editor().revert(el, null);
    expect(el.textContent).toBe('Sold out');
  });

  it('reports the theme the page draws, not the system setting', () => {
    document.documentElement.classList.add('dark');
    expect(editor().appearance()).toBe('dark');
    document.documentElement.classList.remove('dark');
    document.body.setAttribute('data-theme', 'light');
    expect(editor().appearance()).toBe('light');
    document.body.removeAttribute('data-theme');
    expect(editor().appearance()).toBeNull();
  });

  it('installs the same editor from the source text the page receives', () => {
    runInThisContext(EDIT_REMOVE);
    runInThisContext(EDIT_INSTALL);
    const el = render('<div style="margin: 4px" data-target>x</div>');
    editor().set(el, X.margin, '9px');
    editor().revertAll();
    expect(el.style.cssText).toBe('margin: 4px;');
  });

  it('measures the parts on screen together, and nothing when none is', () => {
    document.body.innerHTML = '<p id="a">a</p><p id="b">b</p><p id="far">c</p>';
    const boxes = new Map<string, [number, number, number, number]>([
      ['a', [10, 20, 100, 40]],
      ['b', [50, 200, 30, 10]],
      ['far', [10, 5000, 100, 40]],
    ]);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const [x, y, width, height] = boxes.get(this.id) ?? [0, 0, 0, 0];
      return DOMRect.fromRect({ x, y, width, height });
    });
    const byId = (id: string) => document.getElementById(id) ?? document.body;
    expect(editor().box([byId('a'), byId('b'), byId('far')])).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 190,
    });
    expect(editor().box([byId('far')])).toBeNull();
  });
});
