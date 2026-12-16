// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { PAGE_ELEMENT_INFO, type PageElementInfo, pageElementInfo } from './page-element-info';

// The page receives the function as source text, so the tests run that text, not the import.
// SAFETY: PAGE_ELEMENT_INFO is the source of a function taking no arguments and returning PageElementInfo.
const shipped = new Function(`return ${PAGE_ELEMENT_INFO}`)() as (this: Element) => PageElementInfo;

/** Runs the shipped text and the function it came from, which must agree. */
function run(el: Element): PageElementInfo {
  const info = pageElementInfo(el);
  expect(shipped.call(el)).toEqual(info);
  return info;
}

type FakeFiber = {
  type: unknown;
  return?: FakeFiber | null;
  _debugSource?: { fileName: string; lineNumber: number; columnNumber?: number };
  _debugStack?: { stack: string };
};

function render(html: string): HTMLElement {
  document.body.innerHTML = html;
  const target = document.querySelector<HTMLElement>('[data-target]');
  if (!target) throw new Error('fixture has no [data-target]');
  return target;
}

type FakeVue = { type: { name?: string; __file?: string }; parent: FakeVue | null };
type FakeSvelte = { loc: { file: string; line?: number } };

function withExpando(el: Element, key: string, value: FakeFiber | FakeVue | FakeSvelte): void {
  Object.defineProperty(el, key, { value, enumerable: true, configurable: true });
}

function PricingCard() {}
function App() {}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('pageElementInfo (run in the page)', () => {
  it('gives a plain element a unique selector and its visible text', () => {
    const el = render(
      '<ul><li>One</li><li class="item x-1234abcd" data-target>  Two\n items </li></ul>',
    );
    const info = run(el);
    expect(info).toEqual({
      selector: 'li.item:nth-of-type(2)',
      text: 'Two items',
      components: [],
      source: null,
    });
    expect(document.querySelectorAll(info.selector)).toHaveLength(1);
  });

  it('labels an input by its accessible name and never reads what was typed', () => {
    const el = render('<input id="pw" type="password" aria-label="Password" data-target>');
    if (!(el instanceof HTMLInputElement)) throw new Error('fixture is not an input');
    el.value = 'hunter2';
    expect(run(el)).toMatchObject({ selector: '#pw', text: 'Password' });
  });

  it('reads React 18 _debugSource as an exact line and walks up to four component names', () => {
    const el = render('<div><button data-target>Buy</button></div>');
    const fiber: FakeFiber = {
      type: 'button',
      _debugSource: { fileName: '/work/shop/src/Card.tsx', lineNumber: 12, columnNumber: 5 },
      return: {
        type: { $$typeof: Symbol.for('react.memo'), type: PricingCard },
        return: { type: { render: App, displayName: 'Shell' }, return: null },
      },
    };
    withExpando(el, '__reactFiber$abc123', fiber);
    expect(run(el)).toMatchObject({
      components: ['PricingCard', 'Shell'],
      source: { file: '/work/shop/src/Card.tsx', line: 12, column: 5, approximate: false },
    });
  });

  it('takes the first frame outside React from a React 19 _debugStack, marked approximate', () => {
    const el = render('<p><span data-target>$29</span></p>');
    const stack = [
      'Error: react-stack-top-frame',
      '    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=9:250:20)',
      '    at PricingCard (http://localhost:5173/src/Card.tsx?t=1714:31:7)',
      '    at react-stack-bottom-frame (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=9:1:1)',
    ].join('\n');
    const parent = el.parentElement;
    if (!parent) throw new Error('fixture has no parent');
    withExpando(parent, '__reactFiber$x', {
      type: 'p',
      _debugStack: { stack },
      return: { type: PricingCard, return: null },
    });
    expect(run(el)).toMatchObject({
      components: ['PricingCard'],
      source: {
        file: 'http://localhost:5173/src/Card.tsx?t=1714',
        line: 31,
        column: 7,
        approximate: true,
      },
    });
  });

  it('skips library frames and takes the source from the nearest app component', () => {
    const el = render('<b data-target>x</b>');
    const libraryOnly = [
      'Error: react-stack-top-frame',
      '    at jsxDEV (http://h/node_modules/react/jsx-dev-runtime.js:1:1)',
      '    at LibButton (http://h/node_modules/.vite/deps/ui-kit.js?v=2:40:9)',
    ].join('\n');
    const appFrame = 'Error: react-stack-top-frame\n    at Toolbar (http://h/src/Toolbar.tsx:8:3)';
    withExpando(el, '__reactFiber$y', {
      type: 'b',
      _debugStack: { stack: libraryOnly },
      return: { type: PricingCard, _debugStack: { stack: appFrame }, return: null },
    });
    expect(run(el).source).toEqual({
      file: 'http://h/src/Toolbar.tsx',
      line: 8,
      column: 3,
      approximate: true,
    });
  });

  it('reads the Vue file from __vueParentComponent', () => {
    const el = render('<section><h2 data-target>Hello</h2></section>');
    withExpando(el, '__vueParentComponent', {
      type: { __file: '/work/shop/src/components/HelloCard.vue' },
      parent: { type: { name: 'App' }, parent: null },
    });
    expect(run(el)).toMatchObject({
      components: ['HelloCard', 'App'],
      source: { file: '/work/shop/src/components/HelloCard.vue', approximate: false },
    });
  });

  it('reads the Svelte file from __svelte_meta and marks its line approximate', () => {
    const el = render('<div><p data-target>Hi</p></div>');
    withExpando(el, '__svelte_meta', { loc: { file: 'src/lib/Greeting.svelte', line: 4 } });
    expect(run(el)).toMatchObject({
      components: ['Greeting'],
      source: { file: 'src/lib/Greeting.svelte', line: 4, approximate: true },
    });
  });

  it('never calls a getter the page puts where a framework expando belongs', () => {
    const el = render('<em id="trap" data-target>careful</em>');
    let reads = 0;
    Object.defineProperty(el, '__vueParentComponent', {
      enumerable: true,
      get() {
        reads += 1;
        throw new Error('no peeking');
      },
    });
    expect(run(el)).toEqual({ selector: '#trap', text: 'careful', components: [], source: null });
    expect(reads).toBe(0);
  });

  it('keeps what it read before framework data of the wrong shape', () => {
    const el = render('<em id="odd" data-target>odd</em>');
    withExpando(el, '__reactFiber$z', {
      type: PricingCard,
      return: { type: { displayName: 42 }, return: null },
    });
    expect(run(el)).toEqual({
      selector: '#odd',
      text: 'odd',
      components: ['PricingCard'],
      source: null,
    });
  });
});
