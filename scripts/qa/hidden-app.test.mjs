import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(join(import.meta.dirname, 'hidden-app.cjs'), 'utf-8');

/** Every native call that would reach the person's screen or speakers, as Electron exposes it. */
function fakeElectron() {
  const native = vi.fn();
  class Notification {}
  Notification.prototype.show = native;
  const app = Object.assign(new EventEmitter(), {
    commandLine: { appendSwitch: vi.fn() },
    focus: native,
    exit: vi.fn(),
  });
  const shell = { openExternal: native, openPath: native, showItemInFolder: native };
  const dialog = {
    showMessageBox: native,
    showOpenDialog: native,
    showSaveDialog: native,
    showErrorBox: native,
  };
  return { native, electron: { app, dialog, Notification, shell } };
}

describe('hidden QA app', () => {
  let native;
  let electron;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ({ native, electron } = fakeElectron());
    // The file runs inside Electron, whose module only exists there, so it is handed the fake.
    new Function('require', source)(() => electron);
  });

  it('never raises a window, while telling the app it is being watched', () => {
    const window = { setOpacity: vi.fn(), setFullScreenable: vi.fn() };
    const raising = [
      'show',
      'showInactive',
      'focus',
      'restore',
      'minimize',
      'maximize',
      'setFullScreen',
    ];
    for (const name of raising) window[name] = native;
    electron.app.emit('browser-window-created', {}, window);

    for (const name of raising) window[name](true);
    electron.app.focus({ steal: true });

    expect(native).not.toHaveBeenCalled();
    expect(window.setOpacity).toHaveBeenCalledWith(0);
    expect(window.setFullScreenable).toHaveBeenCalledWith(false);
    expect([window.isVisible(), window.isFocused()]).toEqual([true, true]);
  });

  it('counts a window the app hid as unseen until the app shows it again', () => {
    const window = { setOpacity: vi.fn(), setFullScreenable: vi.fn(), show: native, hide: native };
    electron.app.emit('browser-window-created', {}, window);

    window.hide();
    expect([window.isVisible(), window.isFocused()]).toEqual([false, false]);
    window.show();
    expect([window.isVisible(), window.isFocused()]).toEqual([true, true]);
    expect(native).not.toHaveBeenCalled();
  });

  it('makes the popups of a page hidden, and changes nothing else about them', () => {
    const set = vi.fn();
    const contents = { setWindowOpenHandler: set };
    electron.app.emit('web-contents-created', {}, contents);
    const answers = {
      popup: { action: 'allow', overrideBrowserWindowOptions: { width: 300 } },
      link: { action: 'deny' },
    };
    contents.setWindowOpenHandler(({ url }) => answers[url]);

    const answer = set.mock.calls[0][0];
    expect(answer({ url: 'popup' })).toEqual({
      action: 'allow',
      overrideBrowserWindowOptions: { width: 300, show: false },
    });
    expect(answer({ url: 'link' }).action).toBe('deny');
  });

  it('opens no DevTools window, notification, sound, link, file or folder', async () => {
    const contents = { openDevTools: native, toggleDevTools: native };
    electron.app.emit('web-contents-created', {}, contents);

    contents.openDevTools({ mode: 'detach' });
    contents.toggleDevTools();
    new electron.Notification().show();
    await electron.shell.openExternal('https://example.com');
    electron.shell.showItemInFolder('/tmp/a');

    // An empty string is how Electron reports that the file opened.
    expect(await electron.shell.openPath('/tmp/a')).toBe('');
    expect(native).not.toHaveBeenCalled();
    expect(electron.app.commandLine.appendSwitch).toHaveBeenCalledWith('mute-audio');
  });

  it('can refuse a notification, as macOS does for an app run from source', () => {
    vi.stubEnv('FRINK_QA_REFUSE_NOTICES', '1');
    new Function('require', source)(() => electron);
    vi.unstubAllEnvs();
    const notification = Object.assign(new electron.Notification(), { emit: vi.fn() });

    notification.show();

    expect(notification.emit).toHaveBeenCalledExactlyOnceWith('failed', {}, expect.any(String));
    expect(native).not.toHaveBeenCalled();
  });

  it('answers a question box with its last button, so a page asking confirm() is not left waiting', async () => {
    const question = { message: 'Move to Trash?', buttons: ['OK', 'Cancel'] };
    // Electron passes the owning window first when there is one.
    for (const args of [[question], [{}, question]])
      expect(await electron.dialog.showMessageBox(...args)).toMatchObject({ response: 1 });
    expect(await electron.dialog.showMessageBox({ message: 'Done' })).toMatchObject({
      response: 0,
    });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Move to Trash?'));
    expect(native).not.toHaveBeenCalled();
  });

  it('fails a file picker at once, saying how to see it', async () => {
    for (const name of ['showOpenDialog', 'showSaveDialog'])
      await expect(electron.dialog[name]({})).rejects.toThrow('FRINK_QA_VISIBLE=1');
    expect(native).not.toHaveBeenCalled();
  });

  it('ends the boot with the reason when the app reports a failed start', () => {
    electron.dialog.showErrorBox('Database initialization failed', 'disk full');

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('disk full'));
    expect(electron.app.exit).toHaveBeenCalledWith(1);
    expect(native).not.toHaveBeenCalled();
  });
});
