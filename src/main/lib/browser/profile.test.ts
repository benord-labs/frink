import type { Cookie, Cookies } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { appPartition, keepSignedIn } from './profile';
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
