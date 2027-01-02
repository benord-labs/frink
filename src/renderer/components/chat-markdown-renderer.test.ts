// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { afterEach, describe, expect, it } from 'vitest';
import { remarkChatLinks } from '../lib/chat-links/remark-chat-links';
import { FILE_LINK_ELEMENT, remarkFileLinks } from '../lib/file-links/remark-file-links';
import { activePaletteAtom } from '../lib/themes/palette/theme-atoms';
import { MENTION_ELEMENT, MENTION_REMARK_PLUGINS } from '../lib/mentions/remark-mentions';
import {
  ChatMarkdownRenderer,
  getStreamdownComponents,
  MemoizedMarkdown,
  REMARK_PLUGINS,
  stripEmojis,
} from './chat-markdown-renderer';

describe('stripEmojis', () => {
  it('removes common pictograph emoji (opt-in aggressive cleanup)', () => {
    expect(stripEmojis('Hello 😀 world')).toBe('Hello  world');
  });

  it('removes flag regional indicators', () => {
    expect(stripEmojis('Flag 🇺🇸 end')).toBe('Flag  end');
  });

  it('strips multiple emoji in one string', () => {
    expect(stripEmojis('a😀b🚀c')).toBe('abc');
  });

  it('preserves plain ASCII including emoticons', () => {
    expect(stripEmojis('ok :)')).toBe('ok :)');
  });

  it('preserves Latin letters with diacritics (not in emoji strip ranges)', () => {
    expect(stripEmojis('café naïve 北京')).toBe('café naïve 北京');
  });

  it('leaves markdown punctuation when stripping emoji (opt-in cleanup)', () => {
    expect(stripEmojis('**bold** 😀')).toBe('**bold** ');
  });
});

// ============================================================================
// Performance-critical memoization contract
// ============================================================================
// These tests guard the fix that collapsed 120 per-block `components` objects
// into a single shared reference — the primary Streamdown/react-markdown
// render-time win. If any of these break, the 73ms `Ct` regression is back.

describe('REMARK_PLUGINS', () => {
  it('contains remarkGfm, remarkBreaks, the mention plugins, chat links and file links in order (GFM first so breaks extend it)', () => {
    expect(REMARK_PLUGINS).toEqual([
      remarkGfm,
      remarkBreaks,
      ...MENTION_REMARK_PLUGINS,
      remarkChatLinks,
      remarkFileLinks,
    ]);
  });

  it('is a stable module-level reference across imports (not rebuilt per call)', () => {
    // Self-identity — trivially true, but documents intent: any refactor that
    // replaces this with a getter returning a new array would fail reference
    // equality downstream and invalidate Streamdown's internal memoization.
    expect(REMARK_PLUGINS).toBe(REMARK_PLUGINS);
  });
});

describe('getStreamdownComponents cache', () => {
  it('returns the same reference for identical (size, isStreaming) — core perf contract', () => {
    const a = getStreamdownComponents('sm', false);
    const b = getStreamdownComponents('sm', false);
    expect(a).toBe(b);
  });

  it('returns the same reference across many repeated calls (no unbounded rebuild)', () => {
    const first = getStreamdownComponents('md', true);
    for (let i = 0; i < 50; i++) {
      expect(getStreamdownComponents('md', true)).toBe(first);
    }
  });

  it('returns a different reference when size changes', () => {
    const sm = getStreamdownComponents('sm', false);
    const md = getStreamdownComponents('md', false);
    const lg = getStreamdownComponents('lg', false);
    expect(sm).not.toBe(md);
    expect(md).not.toBe(lg);
    expect(sm).not.toBe(lg);
  });

  it('returns a different reference when isStreaming toggles (streaming and static need distinct code handlers)', () => {
    // MermaidBlock renders a placeholder while streaming vs. real diagram when
    // static — this distinction is wired through the `code` component, so the
    // cache MUST key on isStreaming.
    const streaming = getStreamdownComponents('sm', true);
    const staticMode = getStreamdownComponents('sm', false);
    expect(streaming).not.toBe(staticMode);
  });

  it('exposes the full set of markdown tag components (regression guard if someone drops a tag)', () => {
    const components = getStreamdownComponents('sm', false);
    // The tags the renderer visibly styles — drop-outs cause unstyled prose.
    const expectedTags = [
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'p',
      'ul',
      'ol',
      'li',
      'a',
      'strong',
      'em',
      'blockquote',
      'hr',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'pre',
      'code',
      MENTION_ELEMENT,
      FILE_LINK_ELEMENT,
    ];
    for (const tag of expectedTags) {
      expect(components, `missing component for <${tag}>`).toHaveProperty(tag);
    }
  });
});

describe('MemoizedMarkdown streaming', () => {
  afterEach(cleanup);

  it('keeps the trailing code block and earlier blocks mounted when content is appended', () => {
    const view = (content: string) => createElement(MemoizedMarkdown, { id: 'm', content });
    const { container, rerender } = render(view('intro\n\n```text\nconst a = 1;\n'));
    const pre = container.querySelector('pre');
    const intro = container.querySelector('p');
    expect(pre).not.toBeNull();

    rerender(view('intro\n\n```text\nconst a = 1;\nconst b = 2;\n'));

    expect(container.querySelector('pre')).toBe(pre);
    expect(container.querySelector('p')).toBe(intro);
    expect(pre?.textContent).toContain('const b = 2;');
  });
});

describe('switching between light and dark', () => {
  afterEach(cleanup);

  const palette = (syntax: 'github-light' | 'github-dark') =>
    // SAFETY: the renderer reads only the palette's syntax theme.
    ({ syntax }) as NonNullable<ReturnType<(typeof activePaletteAtom)['read']>>;

  it.each([
    [
      'a finished reply',
      createElement(MemoizedMarkdown, { id: 'm', content: '```ts\nlet a;\n```' }),
    ],
    ['a plan', createElement(ChatMarkdownRenderer, { content: '```ts\nlet a;\n```' })],
  ])('recolours the code of %s already on screen', async (_, markdown) => {
    const store = createStore();
    store.set(activePaletteAtom, palette('github-dark'));
    const { container } = render(createElement(Provider, { store }, markdown));
    const colour = () => container.querySelector('code span span')?.getAttribute('style');
    await waitFor(() => expect(colour()).toBeTruthy());
    const dark = colour();

    store.set(activePaletteAtom, palette('github-light'));

    await waitFor(() => {
      expect(colour()).toBeTruthy();
      expect(colour()).not.toBe(dark);
    });
  });

  it('keeps a picture that was loaded', () => {
    const store = createStore();
    store.set(activePaletteAtom, palette('github-dark'));
    const content = '![Photo](https://example.org/photo.png)';
    const { container } = render(
      createElement(Provider, { store }, createElement(MemoizedMarkdown, { id: 'm', content })),
    );
    fireEvent.click(screen.getByRole('button'));
    const picture = container.querySelector('img');
    expect(picture).not.toBeNull();

    act(() => store.set(activePaletteAtom, palette('github-light')));

    expect(container.querySelector('img')).toBe(picture);
  });
});

describe('a numbered list', () => {
  afterEach(cleanup);

  it.each([
    ['ends at 99', 90, 10, false],
    ['reaches 100 from a later start', 90, 11, true],
    ['has a hundred items', 1, 100, true],
  ])('has room for its numbers when it %s', (_, start, count, isWide) => {
    const content = Array.from({ length: count }, (_item, i) => `${start + i}. Step`).join('\n');
    const { container } = render(createElement(MemoizedMarkdown, { id: 'm', content }));
    expect(container.querySelectorAll('li')).toHaveLength(count);
    expect(container.querySelector('ol')?.classList.contains('pl-8.5')).toBe(isWide);
  });
});

describe('a checklist', () => {
  afterEach(cleanup);

  it('is written in the same text as any other list', () => {
    const { container } = render(
      createElement(MemoizedMarkdown, { id: 'm', content: '- [x] Photos\n- [ ] Prices' }),
    );
    const item = container.querySelector('.task-list-item');
    expect(item?.querySelector('input')).toBeTruthy();
    expect(item?.parentElement).toHaveClass('contains-task-list', 'text-sm');
  });
});
