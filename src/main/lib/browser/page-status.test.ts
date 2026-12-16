import { describe, expect, it, vi } from 'vitest';
import {
  FAVICON_MAX_BYTES,
  type FaviconFetch,
  isExternalAppLink,
  nextZoomFactor,
  readFavicon,
} from './page-status';

function iconResponse(bytes: number, type = 'image/png'): Response {
  return new Response(new Uint8Array(bytes).fill(1), { headers: { 'content-type': type } });
}

describe('nextZoomFactor', () => {
  it('steps by 0.1 without drifting, stops at 0.5 and 3, and resets to 100%', () => {
    expect(nextZoomFactor(1.1, 'in')).toBe(1.2);
    expect(nextZoomFactor(0.5, 'out')).toBe(0.5);
    expect(nextZoomFactor(3, 'in')).toBe(3);
    expect(nextZoomFactor(0.55, 'out')).toBe(0.5);
    expect(nextZoomFactor(2.4, 'reset')).toBe(1);
  });
});

describe('isExternalAppLink', () => {
  it('flags links for other apps, never web, blank or local-file addresses', () => {
    expect(isExternalAppLink('mailto:ada@example.com')).toBe(true);
    expect(isExternalAppLink('tel:+441234')).toBe(true);
    for (const url of ['https://a.dev', 'about:blank', 'file:///etc/hosts', 'not a url']) {
      expect(isExternalAppLink(url)).toBe(false);
    }
  });
});

describe('readFavicon', () => {
  it('fetches the first https or local icon as a data URL and never reads a file', async () => {
    const fetchIcon = vi.fn<FaviconFetch>(async () => iconResponse(4));
    const icon = await readFavicon(
      ['file:///Users/a/icon.png', 'http://example.com/a.png', 'https://example.com/b.png'],
      fetchIcon,
    );
    expect(fetchIcon.mock.calls.map(([url]) => url)).toEqual(['https://example.com/b.png']);
    expect(icon).toBe(`data:image/png;base64,${Buffer.from([1, 1, 1, 1]).toString('base64')}`);
    await readFavicon(['http://localhost:5173/favicon.svg'], fetchIcon);
    expect(fetchIcon).toHaveBeenLastCalledWith('http://localhost:5173/favicon.svg', {
      signal: expect.any(AbortSignal),
    });
  });

  it('drops icons over 64 KB, answers that are not images, and keeps small inline ones', async () => {
    const big = vi.fn<FaviconFetch>(async () => iconResponse(FAVICON_MAX_BYTES + 1));
    expect(await readFavicon(['https://a.dev/i.png'], big)).toBeNull();
    const html = vi.fn<FaviconFetch>(async () => iconResponse(10, 'text/html'));
    expect(await readFavicon(['https://a.dev/i.png'], html)).toBeNull();
    const inline = 'data:image/png;base64,AAAA';
    expect(await readFavicon([inline], big)).toBe(inline);
    expect(
      await readFavicon([`data:image/png;base64,${'A'.repeat(FAVICON_MAX_BYTES)}`], big),
    ).toBeNull();
  });
});
