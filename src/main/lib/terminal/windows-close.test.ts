import { expect, it, vi } from 'vitest';
import { closeWithoutNode, withClose } from './windows-close';

it('ends what runs in a Windows terminal before closing it, and starts no Node to list it', async () => {
  const did: string[] = [];
  const _agent = {
    _getConsoleProcessList: () => Promise.reject(new Error('started Frink as Node')),
  };
  // node-pty throws on a signal here, so none may reach it.
  const kill = (signal?: string) => did.push(signal ? 'threw' : 'closed');
  // SAFETY: only these three are used.
  const term = closeWithoutNode({ pid: 7, kill, _agent } as never, (pid, done) => {
    did.push(`ended ${pid}`);
    done();
  });
  term.kill('SIGTERM');
  expect(did).toEqual(['ended 7', 'closed']);
  await expect(_agent._getConsoleProcessList()).resolves.toEqual([]);
});

it.each([
  ['win32', '44.4.3', true],
  ['win32', undefined, false],
  ['darwin', '44.4.3', false],
])('on %s, with Electron %s, closes in its own way: %s', async (platform, electron, isOwn) => {
  const _agent = { _getConsoleProcessList: async () => [1] };
  // SAFETY: only these are used.
  withClose({ kill: () => {}, _agent } as never, { platform, versions: { electron } } as never);
  expect(await _agent._getConsoleProcessList()).toEqual(isOwn ? [] : [1]);
});

it("still closes the terminal where Windows' own tool can not be started", async () => {
  vi.stubEnv('SystemRoot', '/no/such/folder');
  const closed = new Promise<string>((resolve) => {
    // SAFETY: only these three are used.
    closeWithoutNode({ pid: 7, kill: () => resolve('closed'), _agent: {} } as never).kill();
  });
  await expect(closed).resolves.toBe('closed');
  vi.unstubAllEnvs();
});
