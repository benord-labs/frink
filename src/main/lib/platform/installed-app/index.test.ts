import { describe, expect, it, vi } from 'vitest';
import { closeDebugging, isInstalledApp } from '.';

function processOf(kind: 'installed' | 'source' | 'node'): NodeJS.Process {
  const versions = kind === 'node' ? {} : { electron: '44.4.3' };
  const env = { ELECTRON_RENDERER_URL: 'http://localhost:1', FRINK_CDP_PORT: '9', HOME: '/h' };
  // SAFETY: only these three are read.
  return { versions, env, defaultApp: kind === 'source' || undefined } as never;
}

describe('an installed Frink', () => {
  it('writes down no keys of its encrypted connections', () => {
    const installed = processOf('installed');
    installed.env.SSLKEYLOGFILE = '/h/keys';
    const removeSwitch = vi.fn();
    closeDebugging(installed, () => ({ removeSwitch }));
    expect(installed.env).toEqual({ HOME: '/h' });
    expect(removeSwitch).toHaveBeenCalledWith('ssl-key-log-file');
  });

  it('ignores what a copy run from source is started with', () => {
    const installed = processOf('installed');
    closeDebugging(installed, () => ({ removeSwitch: () => undefined }));
    expect(installed.env).toEqual({ HOME: '/h' });
  });

  it('opens no debugging port and keeps no network log, whatever it was started with', () => {
    const removeSwitch = vi.fn();
    closeDebugging(processOf('installed'), () => ({ removeSwitch }));
    const names = removeSwitch.mock.calls.map(([name]) => name);
    expect(names).toEqual(expect.arrayContaining(['remote-debugging-port', 'log-net-log']));
    expect(names).toContain('remote-debugging-pipe');
  });
});

it.each(['source', 'node'] as const)('leaves a copy run by %s as it is', (kind) => {
  const proc = processOf(kind);
  const removeSwitch = vi.fn();
  closeDebugging(proc, () => ({ removeSwitch }));
  expect(isInstalledApp(proc)).toBe(false);
  expect(proc.env).toHaveProperty('FRINK_CDP_PORT', '9');
  expect(removeSwitch).not.toHaveBeenCalled();
});
