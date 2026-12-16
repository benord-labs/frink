/** Where the dev build says an element was written; `approximate` when read from a stack frame. */
type PageSource = { file: string; line?: number; column?: number; approximate: boolean };

/** What the page itself reports about a picked element. Untrusted: main validates and caps it. */
export type PageElementInfo = {
  selector: string;
  text: string;
  /** Innermost first, at most 4. */
  components: string[];
  source: PageSource | null;
};

/** Runs in the page world, where framework expandos are visible. Sent as source text, so it
 * declares everything it uses; it only reads, never runs page values. */
export function pageElementInfo(element: Element): PageElementInfo {
  const MAX_COMPONENTS = 4;
  const LIBRARY_URL = /node_modules|\/\.vite\/deps\/|react-dom|jsx-dev-runtime|jsx-runtime/;
  const JSX_CALL = /^(?:exports\.|Object\.|module\.exports\.)?(?:jsxDEV|jsxs?|createElement)$/;
  const FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;
  const clean = (value: string | null | undefined, max: number): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const escape = (value: string): string =>
    typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(value)
      : value.replace(/[^\w-]/g, (char) => `\\${char}`);
  const unique = (selector: string): boolean => {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  };
  // Hashed or utility-variant classes change between builds; short readable ones help a person.
  const stableClass = (name: string): boolean =>
    /^[a-zA-Z][\w-]{1,40}$/.test(name) && !/\d{3,}|^css-|^sc-|__/.test(name);

  const segmentOf = (el: Element): string => {
    const tag = el.localName;
    const testId = el.getAttribute('data-testid');
    if (testId) return `${tag}[data-testid="${escape(testId)}"]`;
    const classes = Array.from(el.classList).filter(stableClass).slice(0, 2);
    let segment = tag + classes.map((name) => `.${escape(name)}`).join('');
    const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
    const sameTag = siblings.filter((sibling) => sibling.localName === tag);
    if (sameTag.length > 1) segment += `:nth-of-type(${sameTag.indexOf(el) + 1})`;
    return segment;
  };

  const selectorOf = (el: Element): string => {
    if (el.id && unique(`#${escape(el.id)}`)) return `#${escape(el.id)}`;
    const parts: string[] = [];
    for (let node: Element | null = el; node && parts.length < 6; node = node.parentElement) {
      if (node !== el && node.id && unique(`#${escape(node.id)}`)) {
        parts.unshift(`#${escape(node.id)}`);
        break;
      }
      parts.unshift(segmentOf(node));
      if (unique(parts.join(' > ')) || node.localName === 'body') break;
    }
    return parts.join(' > ');
  };

  const textOf = (el: Element): string => {
    const shown = clean(el instanceof HTMLElement ? el.innerText : el.textContent, 200);
    if (shown) return shown;
    const named = ['aria-label', 'placeholder', 'alt', 'title'].map((a) => el.getAttribute(a));
    return clean(named.find(Boolean), 200);
  };

  // React 19 keeps only an Error from JSX creation; its first frame outside React is the JSX line.
  const frameOf = (stack: string | undefined): PageSource | null => {
    if (!stack) return null;
    for (const line of stack.split('\n').slice(0, 40)) {
      const match = FRAME.exec(line);
      if (!match) continue;
      const [, name = '', file = '', row = '', column = ''] = match;
      if (name.includes('react-stack-bottom-frame')) return null;
      if (JSX_CALL.test(name) || LIBRARY_URL.test(file)) continue;
      return { file, line: Number(row), column: Number(column), approximate: true };
    }
    return null;
  };

  // Typed as React's dev builds write them. A host fiber's type is its tag string, on which
  // these fields read as undefined; a value of another shape throws into the catch below.
  type ComponentType = {
    displayName?: string;
    name?: string;
    render?: ComponentType;
    type?: ComponentType;
  };
  type Fiber = {
    type?: ComponentType | null;
    return?: Fiber | null;
    _debugSource?: { fileName?: string; lineNumber?: number; columnNumber?: number } | null;
    _debugStack?: { stack?: string } | null;
  };

  const reactName = (type: ComponentType | null | undefined): string => {
    if (!type) return '';
    const inner = type.render ?? type.type ?? type;
    return clean(type.displayName, 80) || clean(inner.displayName, 80) || clean(inner.name, 80);
  };

  const reactSource = (fiber: Fiber): PageSource | null => {
    const debug = fiber._debugSource;
    if (!debug?.fileName) return frameOf(fiber._debugStack?.stack);
    const { fileName: file, lineNumber: line, columnNumber: column } = debug;
    return { file, line, column, approximate: false };
  };

  const fromReact = (start: Fiber, info: PageElementInfo): void => {
    let fiber: Fiber | null | undefined = start;
    for (let steps = 0; fiber && steps < 80; steps++, fiber = fiber.return) {
      info.source ??= reactSource(fiber);
      const name = reactName(fiber.type);
      if (name && info.components.at(-1) !== name && info.components.length < MAX_COMPONENTS) {
        info.components.push(name);
      }
      if (info.source && info.components.length >= MAX_COMPONENTS) return;
    }
  };

  type VueInstance = {
    type?: { name?: string; __name?: string; __file?: string };
    parent?: VueInstance | null;
  };

  const fromVue = (start: VueInstance, info: PageElementInfo): void => {
    let instance: VueInstance | null | undefined = start;
    for (; instance && info.components.length < MAX_COMPONENTS; instance = instance.parent) {
      const file = clean(instance.type?.__file, 500);
      const fallback = /([\w-]+)\.vue$/.exec(file)?.[1];
      const name = clean(instance.type?.name, 80) || clean(instance.type?.__name, 80) || fallback;
      if (name) info.components.push(name);
      if (file && !info.source) info.source = { file, approximate: false };
    }
  };

  type SvelteMeta = { loc?: { file?: string; line?: number } };

  const fromSvelte = (loc: NonNullable<SvelteMeta['loc']>, info: PageElementInfo): void => {
    const file = clean(loc.file, 500);
    if (!file) return;
    const name = /([\w-]+)\.svelte$/.exec(file)?.[1];
    if (name) info.components.push(name);
    // Svelte 4 counts lines from 0 and Svelte 5 from 1, so the line is only close.
    info.source = { file, line: loc.line, approximate: true };
  };

  // Expandos are own data properties; reading the descriptor never runs a page getter.
  const expando = (el: Element, key: string) => Object.getOwnPropertyDescriptor(el, key)?.value;

  const info: PageElementInfo = {
    selector: selectorOf(element),
    text: textOf(element),
    components: [],
    source: null,
  };
  try {
    let el: Element | null = element;
    for (let depth = 0; el && depth < 15; depth++, el = el.parentElement) {
      const fiberKey = Object.keys(el).find(
        (key) => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'),
      );
      const fiber: Fiber | undefined = fiberKey ? expando(el, fiberKey) : undefined;
      const vue: VueInstance | undefined = expando(el, '__vueParentComponent');
      const svelte: SvelteMeta | undefined = expando(el, '__svelte_meta');
      if (fiber) fromReact(fiber, info);
      else if (vue) fromVue(vue, info);
      else if (svelte?.loc) fromSvelte(svelte.loc, info);
      else continue;
      break;
    }
  } catch {
    // A page can booby-trap its own objects; what was read so far still helps.
  }
  return info;
}

/** Source text for `Runtime.callFunctionOn`, which passes the element as `this`. */
export const PAGE_ELEMENT_INFO = `function () { return (${pageElementInfo.toString()})(this); }`;
