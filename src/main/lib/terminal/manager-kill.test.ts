/** Closing terminals, driven with real shells this file starts itself. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalManager } from './manager';

const PANE = 'pane-1';
const WORKSPACE = 'chat-1';

describe.skipIf(process.platform === 'win32')('closing a terminal', () => {
  let dir: string;
  let manager: TerminalManager;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'frink-terminal-'));
    manager = new TerminalManager();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await manager.killByWorkspaceId(WORKSPACE);
    rmSync(dir, { recursive: true, force: true });
  });

  /** Opens a terminal whose shell runs `onHangup` on SIGHUP, once that handler is in place. */
  async function openTerminal(onHangup: string): Promise<void> {
    const shell = join(dir, 'shell');
    writeFileSync(
      shell,
      `#!/bin/sh\ntrap '${onHangup}' HUP\necho ready\nwhile :; do sleep 0.05; done\n`,
    );
    chmodSync(shell, 0o755);
    vi.stubEnv('SHELL', shell);
    const ready = once(manager, `data:${PANE}`);
    await manager.createOrAttach({ paneId: PANE, workspaceId: WORKSPACE, cwd: dir });
    await ready;
  }

  // zsh exits 1 on SIGHUP, which must not read as a crash and start a replacement shell.
  it('forgets a closed terminal, so archiving its chat later signals no process', async () => {
    await openTerminal('exit 1');

    await manager.kill({ paneId: PANE });
    await vi.waitFor(() => expect(manager.getSession(PANE)).toBeNull());

    const signals = vi.spyOn(process, 'kill');
    expect(await manager.killByWorkspaceId(WORKSPACE)).toEqual({ killed: 0, failed: 0 });
    expect(signals).not.toHaveBeenCalled();
  });

  it('reports a live terminal as killed once its shell exits', async () => {
    await openTerminal('exit 1');

    expect(await manager.killByWorkspaceId(WORKSPACE)).toEqual({ killed: 1, failed: 0 });
    expect(manager.getSession(PANE)).toBeNull();
  });

  it('keeps track of a closed shell that ignores the hangup, and force-kills it later', async () => {
    await openTerminal('');

    await manager.kill({ paneId: PANE });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(manager.getSession(PANE)?.isAlive).toBe(true);

    expect(await manager.killByWorkspaceId(WORKSPACE)).toEqual({ killed: 1, failed: 0 });
    expect(manager.getSession(PANE)).toBeNull();
  });

  it('still finishes a kill when the window drops its terminal listeners meanwhile', async () => {
    await openTerminal('exit 1');

    const killed = manager.killByWorkspaceId(WORKSPACE);
    manager.detachAllListeners();

    expect(await killed).toEqual({ killed: 1, failed: 0 });
  });

  it('keeps a terminal restarted soon after its shell exited', async () => {
    await openTerminal('exit 0');
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const exited = once(manager, `exit:${PANE}`);
    manager.signal({ paneId: PANE, signal: 'SIGHUP' });
    await exited;

    await manager.createOrAttach({ paneId: PANE, workspaceId: WORKSPACE, cwd: dir });
    vi.advanceTimersByTime(5000);

    expect(manager.getSession(PANE)?.isAlive).toBe(true);
  });
});
