import { describe, expect, it } from 'vitest';
import { chatLink, chatLinkId, chatLinksIn } from '.';

describe('chatLinkId', () => {
  it('reads the tab from a link that names one and nothing else', () => {
    expect(chatLinkId('frink://chat/abc123')).toBe('abc123');
  });

  it.each([
    'frink://chat/abc123?send=yes',
    'frink://chat/abc123/approve',
    'frink://chat/',
    'frink://execute/abc123',
    'https://chat/abc123',
    'javascript:frink://chat/abc123',
  ])('is no chat link: %s', (url) => {
    expect(chatLinkId(url)).toBeNull();
  });
});

describe('chatLink', () => {
  it('keeps a name from ending its own link', () => {
    const link = chatLink('Fix [id](x) *now*', 'abc');
    expect(link).toBe('[Fix id (x) now](frink://chat/abc)');
    expect(chatLinksIn(link)).toEqual(['abc']);
  });

  it('names a chat without a name', () => {
    expect(chatLink('', 'abc')).toBe('[Untitled chat](frink://chat/abc)');
  });
});

describe('chatLinksIn', () => {
  it('lists each tab once, in order, and none from code', () => {
    const text =
      'See [B](frink://chat/b), [A](frink://chat/a), [B](frink://chat/b) and `[C](frink://chat/c)`.\n```\n[D](frink://chat/d)\n```';
    expect(chatLinksIn(text)).toEqual(['b', 'a']);
  });
});
