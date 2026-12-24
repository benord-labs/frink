import { describe, expect, it, vi } from 'vitest';
import type { DownloadState } from '../../../../shared/types/voice';
import type { Heard } from '../../../../shared/types/voice/listening';
import type { ListeningFiles } from './engine';
import { ACTIVITY, listeningFilesFor } from './files';
import { createMicrophone, type MicrophoneHost } from './microphone';
import { createListeningService } from './service';

function setup({ installed = true, allowed = true } = {}) {
  const missing: DownloadState = { kind: 'missing', size: 1 };
  const order: string[] = [];
  const session = { audio: vi.fn(), hurry: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
  const start = vi.fn(
    (_request: { id: string }, _files: ListeningFiles, _onHeard: (heard: Heard) => void) => session,
  );
  let present = installed;
  const service = createListeningService({
    install: {
      state: () => missing,
      download: () => missing,
      cancel: async () => missing,
      remove: async () => {
        order.push('remove');
        present = false;
        return missing;
      },
      installed: () =>
        present ? { library: 'lib', backend: 'metal', at: ({ url }) => `here:${url}` } : null,
    },
    listener: { start, stop: async () => void order.push('stop') },
    microphone: { ask: async () => allowed, openSettings: async () => {} },
  });
  return { service, session, start, order };
}

describe('listening service', () => {
  it('starts nothing without the download or the microphone', async () => {
    const request = { id: 'a', senderId: 1 };
    const missing = setup({ installed: false });
    expect(await missing.service.start(request, () => {})).toBe('download');
    const blocked = setup({ allowed: false });
    expect(await blocked.service.start(request, () => {})).toBe('blocked');
    expect(missing.start).not.toHaveBeenCalled();
    expect(blocked.start).not.toHaveBeenCalled();
  });

  it('takes audio only from the window that started the session', async () => {
    const { service, session, start } = setup();
    expect(await service.start({ id: 'a', senderId: 1 }, () => {})).toBe('started');
    expect(start.mock.calls[0][1]).toMatchObject({ activity: `here:${ACTIVITY.url}` });
    const samples = new Float32Array(1);
    service.audio(2, 'a', samples);
    service.audio(1, 'b', samples);
    expect(session.audio).not.toHaveBeenCalled();
    service.audio(1, 'a', samples);
    expect(session.audio).toHaveBeenCalledWith(samples);
    expect(service.session('a')).toBe(session);
    expect(service.session('b')).toBeNull();
  });

  it('ends the process before it deletes the files', async () => {
    const { service, order } = setup();
    await service.remove();
    expect(order).toEqual(['stop', 'remove']);
  });

  it('does not start on files that are being deleted', async () => {
    const { service, start } = setup();
    const removed = service.remove();
    expect(await service.start({ id: 'a', senderId: 1 }, () => {})).toBe('download');
    await removed;
    expect(start).not.toHaveBeenCalled();
  });
});

describe('listening files', () => {
  it('has them for every computer the engine runs on, and says why elsewhere', () => {
    const mac = listeningFilesFor({ platform: 'darwin', arch: 'arm64' });
    expect('files' in mac && mac.files).toHaveLength(3);
    expect(listeningFilesFor({ platform: 'freebsd', arch: 'x64' })).toEqual({
      reason: 'There is no version of dictation for your computer.',
    });
  });
});

describe('microphone', () => {
  const on = (platform: string, allowed: boolean, isolated = false) => {
    const askForMediaAccess = vi.fn(async () => allowed);
    const openExternal = vi.fn(async () => {});
    const host: MicrophoneHost = {
      platform,
      isolated,
      permissions: () => ({
        askForMediaAccess,
        getMediaAccessStatus: () => (allowed ? 'granted' : 'denied'),
      }),
      openExternal,
    };
    return { ...createMicrophone(host), askForMediaAccess, openExternal };
  };

  it('asks in each system’s own way', async () => {
    expect(await on('darwin', false).ask()).toBe(false);
    expect(await on('darwin', true).ask()).toBe(true);
    expect(await on('win32', false).ask()).toBe(false);
    expect(await on('win32', true).ask()).toBe(true);
    expect(await on('linux', false).ask()).toBe(true);
  });

  it('never makes macOS ask for an isolated copy', async () => {
    const qa = on('darwin', false, true);
    expect(await qa.ask()).toBe(true);
    expect(qa.askForMediaAccess).not.toHaveBeenCalled();
  });

  it('opens the privacy page where the system has one', async () => {
    const mac = on('darwin', true);
    await mac.openSettings();
    expect(mac.openExternal).toHaveBeenCalledWith(expect.stringMatching(/Privacy_Microphone$/));
    const linux = on('linux', true);
    await linux.openSettings();
    expect(linux.openExternal).not.toHaveBeenCalled();
  });
});
