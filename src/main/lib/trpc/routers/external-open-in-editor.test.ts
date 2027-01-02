import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnMock, openPathMock, accessMock } = vi.hoisted(() => ({
  accessMock: vi.fn(),
  spawnMock: vi.fn(),
  openPathMock: vi.fn(),
}));

vi.mock('node:fs', () => ({
  promises: { stat: vi.fn(), access: accessMock },
}));

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}));

vi.mock('electron', () => ({
  shell: {
    showItemInFolder: vi.fn(),
    openExternal: vi.fn(),
    openPath: openPathMock,
  },
}));

import { openFileInEditor } from './external';

const SPAWN_OPTS = { stdio: 'ignore' };

function exitChild(code: number) {
  return {
    once(event: string, cb: (...args: unknown[]) => void) {
      if (event === 'close') cb(code);
      return this;
    },
  };
}

function errorChild() {
  return {
    once(event: string, cb: (...args: unknown[]) => void) {
      if (event === 'error') cb(new Error('spawn failed'));
      return this;
    },
  };
}

function startedChild() {
  return {
    once(event: string, cb: () => void) {
      if (event === 'spawn') cb();
      return this;
    },
    off: vi.fn(),
    unref: vi.fn(),
  };
}

// `close` fires with code=null when the process was killed by a signal.
function signalKilledChild() {
  return {
    once(event: string, cb: (...args: unknown[]) => void) {
      if (event === 'close') cb(null);
      return this;
    },
  };
}

describe('openFileInEditor', () => {
  beforeEach(() => {
    spawnMock.mockReset();
    openPathMock.mockReset();
    openPathMock.mockResolvedValue('');
  });

  it('opens in the first available macOS editor (exit 0 wins)', async () => {
    spawnMock.mockReturnValue(exitChild(0));

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: true, editor: 'Cursor' });
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith('open', ['-a', 'Cursor', '/abs/file.ts'], SPAWN_OPTS);
    expect(openPathMock).not.toHaveBeenCalled();
  });

  it('falls through unavailable editors to the default text editor', async () => {
    spawnMock
      .mockReturnValueOnce(exitChild(1)) // Cursor not installed
      .mockReturnValueOnce(exitChild(1)) // VS Code not installed
      .mockReturnValueOnce(exitChild(1)) // Insiders not installed
      .mockReturnValueOnce(exitChild(0)); // open -t

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: true, editor: 'default-text' });
    expect(spawnMock).toHaveBeenNthCalledWith(
      2,
      'open',
      ['-a', 'Visual Studio Code', '/abs/file.ts'],
      SPAWN_OPTS,
    );
    expect(spawnMock).toHaveBeenNthCalledWith(4, 'open', ['-t', '/abs/file.ts'], SPAWN_OPTS);
  });

  it('returns failure when nothing can open the file', async () => {
    spawnMock.mockReturnValue(exitChild(1));
    openPathMock.mockResolvedValue('no application set');

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: false, error: 'no application set' });
  });

  it('survives a spawn launch error and falls back to the system handler', async () => {
    spawnMock.mockReturnValue(errorChild());

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: true, editor: 'default' });
    expect(openPathMock).toHaveBeenCalledWith('/abs/file.ts');
  });

  it('continues past an editor that errors on launch to a working one', async () => {
    spawnMock
      .mockReturnValueOnce(errorChild()) // Cursor launch errors
      .mockReturnValueOnce(exitChild(0)); // VS Code opens

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: true, editor: 'Visual Studio Code' });
    expect(openPathMock).not.toHaveBeenCalled();
  });

  it('treats a signal-killed editor process as a failure and keeps probing', async () => {
    spawnMock
      .mockReturnValueOnce(signalKilledChild()) // Cursor killed (close code null)
      .mockReturnValueOnce(exitChild(0)); // VS Code opens

    const result = await openFileInEditor('/abs/file.ts', undefined, 'darwin');

    expect(result).toEqual({ success: true, editor: 'Visual Studio Code' });
  });

  it('resolves a relative path against cwd', async () => {
    spawnMock.mockReturnValue(exitChild(0));

    await openFileInEditor('src/a.ts', '/project', 'darwin');

    expect(spawnMock).toHaveBeenCalledWith(
      'open',
      ['-a', 'Cursor', '/project/src/a.ts'],
      SPAWN_OPTS,
    );
  });

  it('passes a path with spaces as a single argument', async () => {
    spawnMock.mockReturnValue(exitChild(0));

    await openFileInEditor('/abs/my file.ts', undefined, 'darwin');

    expect(spawnMock).toHaveBeenCalledWith('open', ['-a', 'Cursor', '/abs/my file.ts'], SPAWN_OPTS);
  });

  it('uses the system handler on Linux', async () => {
    const result = await openFileInEditor('/abs/file.ts', undefined, 'linux');

    expect(result).toEqual({ success: true, editor: 'default' });
    expect(spawnMock).not.toHaveBeenCalled();
    expect(openPathMock).toHaveBeenCalledWith('/abs/file.ts');
  });
});

describe('openFileInEditor on Windows', () => {
  const NOTEPAD = 'C:\\Windows\\System32\\notepad.exe';
  const USER_CURSOR = 'C:\\Users\\me\\AppData\\Local\\Programs\\cursor\\Cursor.exe';
  const USER_CODE = 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe';
  const MACHINE_CURSOR = 'C:\\Program Files\\cursor\\Cursor.exe';
  const MACHINE_CODE = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';

  function installed(...exes: string[]) {
    accessMock.mockImplementation(async (file: string) => {
      if (!exes.includes(file)) throw new Error('ENOENT');
    });
  }

  beforeEach(() => {
    spawnMock.mockReset();
    spawnMock.mockReturnValue(startedChild());
    openPathMock.mockReset();
    openPathMock.mockResolvedValue('');
    installed();
    vi.stubEnv('LOCALAPPDATA', 'C:\\Users\\me\\AppData\\Local');
    vi.stubEnv('ProgramFiles', 'C:\\Program Files');
    vi.stubEnv('SystemRoot', 'C:\\Windows');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    'setup.cmd',
    'a.bat',
    'a.js',
    'a.vbs',
    'a.exe',
    'a.ps1',
    'a.lnk',
    'Makefile',
    'my folder/a file.bat',
  ])('shows %s in Notepad instead of running it', async (file) => {
    const result = await openFileInEditor(file, '/repo', 'win32');

    expect(result).toEqual({ success: true, editor: 'Notepad' });
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock.mock.calls[0].slice(0, 2)).toEqual([NOTEPAD, [`/repo/${file}`]]);
    expect(spawnMock.mock.calls[0][2]).not.toHaveProperty('shell');
    expect(openPathMock).not.toHaveBeenCalled();
  });

  it.each([
    [USER_CURSOR, 'Cursor'],
    [MACHINE_CURSOR, 'Cursor'],
    [USER_CODE, 'Visual Studio Code'],
    [MACHINE_CODE, 'Visual Studio Code'],
  ])('opens the editor installed at %s', async (exe, editor) => {
    installed(exe);

    expect(await openFileInEditor('/repo/a.js', undefined, 'win32')).toEqual({
      success: true,
      editor,
    });
    expect(spawnMock.mock.calls[0].slice(0, 2)).toEqual([exe, ['/repo/a.js']]);
  });

  it('starts the editor without the variables that would run the file or limit its terminal', async () => {
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', '1');

    await openFileInEditor('/repo/a.js', undefined, 'win32');

    const { env } = spawnMock.mock.calls[0][2];
    expect(env.LOCALAPPDATA).toBe('C:\\Users\\me\\AppData\\Local');
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env).not.toHaveProperty('NoDefaultCurrentDirectoryInExePath');
  });

  it('reports an editor that does not start, and still never runs the file', async () => {
    spawnMock.mockReturnValue(errorChild());

    expect(await openFileInEditor('/repo/setup.cmd', undefined, 'win32')).toEqual({
      success: false,
      error: "Windows couldn't start Notepad. Open the file from your editor instead.",
    });
    expect(openPathMock).not.toHaveBeenCalled();
  });

  it.each(['/repo/a.png', '/repo/a.pdf'])('opens %s in its usual viewer', async (file) => {
    expect(await openFileInEditor(file, undefined, 'win32')).toEqual({
      success: true,
      editor: 'default',
    });
    expect(openPathMock).toHaveBeenCalledWith(file);
    expect(spawnMock).not.toHaveBeenCalled();
  });
});
