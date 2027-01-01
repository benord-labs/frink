import type { Cookie, Cookies, Session } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { appPartition, browseAsChrome, chromeUserAgent, keepSignedIn } from './profile';
import { stub } from './test-stub';

const DAY_S = 86_400;

function cookie(fields: Partial<Cookie> & Pick<Cookie, 'name' | 'domain'>): Cookie {
  return { value: 'v', path: '/', sameSite: 'lax', secure: true, httpOnly: true, ...fields };
}

describe('appPartition', () => {
  it('keeps one profile per app and address, and refuses an id that could escape it', () => {
    const here = appPartition('stockroom', 'http://localhost:3000');
    expect(here).toMatch(/^persist:frink-app-stockroom-[0-9a-f]{12}$/);
    expect(appPartition('stockroom', 'http://localhost:3000')).toBe(here);
    expect(appPartition('stockroom', 'http://localhost:3001')).not.toBe(here);
    expect(() => appPartition('../x', 'http://localhost:3000')).toThrow(/app id/);
  });
});

describe('the user agent sites see', () => {
  const ENGINE = 'AppleWebKit/537.36 (KHTML, like Gecko)';

  it.each([
    'Macintosh; Intel Mac OS X 10_15_7',
    'Windows NT 10.0; Win64; x64',
    'X11; Linux x86_64',
  ])('is that of Chrome on %s, naming neither Frink nor Electron', (os) => {
    const chrome = `Mozilla/5.0 (${os}) ${ENGINE} Chrome/152.0.0.0 Safari/537.36`;
    const electron = `Mozilla/5.0 (${os}) ${ENGINE} Frink/0.4.0 Chrome/152.0.7977.130 Electron/44.4.3 Safari/537.36`;
    expect(chromeUserAgent(electron)).toBe(chrome);
    expect(chromeUserAgent(chrome)).toBe(chrome);
  });

  it('is set on the page that is already open as well as on its profile', () => {
    const forProfile = vi.fn();
    const forPage = vi.fn();
    const electron = `Mozilla/5.0 (X11) ${ENGINE} Frink/1.0.0 Chrome/152.0.1.2 Electron/44.4.3 Safari/537.36`;
    browseAsChrome({
      session: stub<Session>({ getUserAgent: () => electron, setUserAgent: forProfile }),
      setUserAgent: forPage,
    });
    expect(forProfile).toHaveBeenCalledWith(chromeUserAgent(electron));
    expect(forPage).toHaveBeenCalledWith(chromeUserAgent(electron));
  });
});

describe('keepSignedIn', () => {
  it('gives session cookies a month, keeps their reach and flags, and saves past a refused one', async () => {
    const set = vi.fn<Cookies['set']>(async (details) => {
      if (details.name === 'refused') throw new Error('Failed to set cookie');
    });
    const get = vi.fn<Cookies['get']>(async () => [
      cookie({ name: 'refused', domain: 'site.test', hostOnly: true }),
      cookie({ name: 'host', domain: 'site.test', hostOnly: true, path: '/app', session: true }),
      cookie({ name: 'wide', domain: '.site.test', hostOnly: false, secure: false }),
    ]);
    const flushStore = vi.fn(async () => {});
    await keepSignedIn({ cookies: stub<Cookies>({ get, set, flushStore }) });

    expect(get).toHaveBeenCalledWith({ session: true });
    const [, host, wide] = set.mock.calls.map(([details]) => details);
    expect(host).toMatchObject({ url: 'https://site.test/app', httpOnly: true, sameSite: 'lax' });
    expect(host).not.toHaveProperty('domain');
    expect(wide).toMatchObject({ url: 'http://site.test/', domain: '.site.test' });
    const days = ((host.expirationDate ?? 0) - Date.now() / 1000) / DAY_S;
    expect(days).toBeCloseTo(30, 1);
    expect(flushStore).toHaveBeenCalledOnce();
  });
});
