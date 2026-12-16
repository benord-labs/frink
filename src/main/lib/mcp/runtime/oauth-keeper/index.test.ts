import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrinkMcpCredentials, FrinkMcpCredentialsFile, FrinkMcpServerConfig } from '../../types';
import { createOAuthKeeper, type OAuthKeeperDeps, startMcpOAuthKeeper, stopMcpOAuthKeeper } from '.';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const remote: FrinkMcpServerConfig = {
  name: 'remote',
  type: 'cloud_api',
  authType: 'oauth',
  command: '',
  url: 'https://example.test/mcp',
};

function signIn(accessToken: string, expiresAt: number | undefined, extra = {}): FrinkMcpCredentials {
  return { oauth: { accessToken, refreshToken: 'r', clientId: 'c', expiresAt, ...extra } };
}

/** A credentials store whose refresh writes back and re-plans, as the real write listener does. */
function harness(initial: FrinkMcpCredentialsFile['servers'], servers = { remote }) {
  let file: FrinkMcpCredentialsFile = { servers: initial };
  const refresh = vi.fn<OAuthKeeperDeps['refresh']>();
  const deps: OAuthKeeperDeps = {
    readCredentials: async () => file,
    readServers: async () => servers,
    refresh,
  };
  const keeper = createOAuthKeeper(deps);
  const write = (name: string, credentials: FrinkMcpCredentials) => {
    file = { servers: { ...file.servers, [name]: credentials } };
    keeper.plan(file);
    return credentials;
  };
  return { keeper, refresh, write, deps, read: () => file };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  stopMcpOAuthKeeper();
  vi.useRealTimers();
});

describe('createOAuthKeeper', () => {
  it('refreshes a token ten minutes before it expires, then plans the next from the new token', async () => {
    const h = harness({ remote: signIn('first', NOW + 60 * MINUTE) });
    h.refresh.mockImplementation(async (name) => h.write(name, signIn('second', NOW + 120 * MINUTE)));
    h.keeper.plan(h.read());

    await vi.advanceTimersByTimeAsync(49 * MINUTE);
    expect(h.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(h.refresh).toHaveBeenCalledWith('remote', remote, expect.anything(), 11 * MINUTE);
    expect(h.refresh.mock.calls[0]?.[2].oauth?.accessToken).toBe('first');

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.refresh.mock.calls[1]?.[2].oauth?.accessToken).toBe('second');
  });

  it('backs off while the server is unreachable, and stops once it refuses the grant', async () => {
    const stale = signIn('stale', NOW - MINUTE);
    const h = harness({ remote: stale });
    h.refresh.mockResolvedValueOnce(stale).mockResolvedValueOnce(stale);
    h.refresh.mockImplementationOnce(async (name) =>
      h.write(name, signIn('stale', NOW - MINUTE, { reauthRequired: true })),
    );
    h.keeper.plan(h.read());

    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(h.refresh).toHaveBeenCalledTimes(3);
    expect(h.keeper.scheduled()).toEqual([]);
  });

  it('retries after a failed read instead of giving up on the token', async () => {
    const h = harness({ remote: signIn('stale', NOW - MINUTE) });
    h.keeper.plan(h.read());
    const readCredentials = vi.spyOn(h.deps, 'readCredentials').mockRejectedValueOnce(new Error('locked'));

    await vi.advanceTimersByTimeAsync(30_000);
    expect(readCredentials).toHaveBeenCalledOnce();
    expect(h.keeper.scheduled()).toEqual(['remote']);
  });

  it('plans only tokens that expire and can be renewed without the user', () => {
    const h = harness({
      forever: signIn('a', undefined),
      refused: signIn('b', NOW + MINUTE, { reauthRequired: true }),
      noRefresh: { oauth: { accessToken: 'c', expiresAt: NOW + MINUTE } },
      apiKey: { headers: { Authorization: 'Bearer k' } },
      remote: signIn('d', NOW + 60 * MINUTE),
    });
    h.keeper.plan(h.read());
    expect(h.keeper.scheduled()).toEqual(['remote']);
  });

  it('drops a timer when its credential is removed or the server is disabled', async () => {
    const h = harness({ remote: signIn('first', NOW + 60 * MINUTE) }, { remote: { ...remote, enabled: false } });
    h.keeper.plan(h.read());
    await vi.advanceTimersByTimeAsync(50 * MINUTE);
    expect(h.refresh).not.toHaveBeenCalled();

    h.keeper.plan({ servers: { remote: signIn('again', NOW + 60 * MINUTE) } });
    h.keeper.plan({ servers: {} });
    expect(h.keeper.scheduled()).toEqual([]);
  });

  it('re-plans a far-off expiry each day without refreshing early', async () => {
    const h = harness({ remote: signIn('long', NOW + 10 * 24 * 60 * MINUTE) });
    h.keeper.plan(h.read());
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.keeper.scheduled()).toEqual(['remote']);
  });
});

describe('startMcpOAuthKeeper', () => {
  it('plans every credential afresh on wake and unlock, and stops for good when the app quits', async () => {
    const power = new EventEmitter();
    const appEvents = new EventEmitter();
    const h = harness({ remote: signIn('first', NOW + 60 * MINUTE) });
    const readCredentials = vi.spyOn(h.deps, 'readCredentials');
    const keeper = startMcpOAuthKeeper(h.deps, power, appEvents);
    await vi.advanceTimersByTimeAsync(0);
    expect(keeper.scheduled()).toEqual(['remote']);

    power.emit('resume');
    power.emit('unlock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(readCredentials).toHaveBeenCalledTimes(3);

    appEvents.emit('will-quit');
    expect(keeper.scheduled()).toEqual([]);
    expect(power.listenerCount('resume')).toBe(0);
    expect(power.listenerCount('unlock-screen')).toBe(0);
    expect(appEvents.listenerCount('will-quit')).toBe(0);
  });
});
