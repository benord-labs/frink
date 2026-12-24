import { describe, expect, it, vi } from 'vitest';
import type { VoiceChunk, VoiceEnd } from '../../../shared/types/voice';
import * as sentry from '../sentry';
import { createAppRouter } from '../trpc/routers';
import { createVoiceService } from './index';
import type { InstalledFiles } from './local/install';
import { createVoiceSettings } from './settings';
import { VoiceError } from './speech';

type Job = { text: string; voice: string | null; speed: number };

const audio = { pcm: new ArrayBuffer(2), sampleRate: 24_000, speed: 1.2 };
const installed: InstalledFiles = {
  library: 'lib',
  model: 'model',
  pronunciation: 'words',
  cache: 'cache',
  backend: 'cpu',
};

function setup(files: InstalledFiles | null = installed) {
  const stored = new Map<string, unknown>();
  const settings = createVoiceSettings(
    {
      // SAFETY: each key is only ever written with the type it is read with.
      get: <T>(key: string) => stored.get(key) as T | undefined,
      set: (key, value) => void stored.set(key, value),
    },
    {
      encrypt: (value) => `locked:${value}`,
      decrypt: (value) => value.replace('locked:', ''),
    },
  );
  const missing = { kind: 'missing' as const, size: 1 };
  const local = {
    install: {
      state: () => missing,
      download: () => missing,
      cancel: async () => missing,
      remove: vi.fn(async () => missing),
      installed: () => files,
    },
    engine: {
      speak: vi.fn(async (_job: Job, _files: InstalledFiles, _signal: AbortSignal) => audio),
      stop: vi.fn(async () => {}),
      keepWarm: vi.fn(() => vi.fn()),
    },
  };
  const elevenLabs = {
    voices: vi.fn(async () => []),
    speak: vi.fn(async (_key: string, _job: Job, _signal: AbortSignal) => audio),
  };
  return {
    service: createVoiceService({ settings, local, elevenLabs }),
    local,
    elevenLabs,
    stored,
  };
}

/** A window that asked, with what it was sent. */
function listen() {
  const chunks: VoiceChunk[] = [];
  let open = true;
  let finish = (_end: VoiceEnd): void => {};
  const ended = new Promise<VoiceEnd>((resolve) => (finish = resolve));
  return {
    chunks,
    ended,
    close: () => (open = false),
    listener: {
      isOpen: () => open,
      chunk: (chunk: VoiceChunk) => void chunks.push(chunk),
      end: finish,
    },
  };
}

const text = 'One.\n\n```ts\ncode();\n```\n\nTwo. Three.';

describe('voice service', () => {
  it('reads a reply sentence by sentence with the chosen voice and speed', async () => {
    const { service, local } = setup();
    service.settings.save({ engine: 'local', speed: 1.2 });
    const window = listen();
    service.speak({ id: 'a', text }, window.listener);
    // A speed picked while it reads is the player's to apply, not a second change here.
    service.settings.save({ speed: 1.5 });
    expect(await window.ended).toEqual({ id: 'a', error: null });
    expect(window.chunks).toEqual([0, 1, 2].map((index) => ({ id: 'a', index, ...audio })));
    expect(local.engine.speak.mock.calls.map(([job]) => job)).toEqual(
      ['One.', 'Two.', 'Three.'].map((sentence) => ({
        text: sentence,
        voice: 'bf_emma',
        speed: 1.2,
      })),
    );
  });

  it('says a reply while it is still being written, as one request', async () => {
    const { service, local } = setup();
    let write = (_sentence: string | null): void => {};
    async function* reply() {
      yield 'One.';
      const next = await new Promise<string | null>((resolve) => (write = resolve));
      if (next) yield next;
    }
    const window = listen();
    // The voices built into the computer cannot be used here, so Frink's own speaks instead.
    service.settings.save({ engine: 'system' });
    expect(service.speakReply('a', reply(), window.listener)).toBe(true);
    await vi.waitFor(() => expect(window.chunks).toHaveLength(1));
    write('Two.');
    expect(await window.ended).toEqual({ id: 'a', error: null });
    expect(window.chunks.map(({ index }) => index)).toEqual([0, 1]);
    service.keepWarm();
    expect(local.engine.keepWarm).toHaveBeenCalledWith(installed);
  });

  it('leaves a reply to be read when no voice is ready, and uses ElevenLabs once it can', async () => {
    const { service, local, elevenLabs } = setup(null);
    const silent = listen();
    expect(service.speakReply('a', ['One.'], silent.listener)).toBe(false);
    service.keepWarm()();
    expect(local.engine.keepWarm).not.toHaveBeenCalled();

    service.settings.save({ engine: 'elevenlabs' });
    service.settings.saveKey('secret');
    const spoken = listen();
    expect(service.speakReply('b', ['One.'], spoken.listener)).toBe(true);
    await spoken.ended;
    expect(elevenLabs.speak).toHaveBeenCalledOnce();
  });

  it('refuses system voices, which speak in the window', () => {
    const { service } = setup();
    service.settings.save({ engine: 'system' });
    expect(() => service.speak({ id: 'a', text }, listen().listener)).toThrow('System voices');
  });

  it('offers the free voice the first time, and asks for a key only once ElevenLabs is chosen', async () => {
    const { service } = setup(null);
    const first = listen();
    service.speak({ id: 'a', text }, first.listener);
    expect((await first.ended).error).toContain('free and downloads once');

    service.settings.save({ engine: 'elevenlabs' });
    const second = listen();
    service.speak({ id: 'b', text }, second.listener);
    expect((await second.ended).error).toContain('Add your ElevenLabs key');
    await expect(service.voices('elevenlabs')).rejects.toThrow('Add your ElevenLabs key');
  });

  it('stores the ElevenLabs key encrypted and uses it until it is removed', async () => {
    const { service, elevenLabs, stored } = setup();
    service.settings.saveKey('secret');
    expect([...stored.values()]).toEqual(['locked:secret']);
    service.settings.save({ engine: 'elevenlabs' });
    const window = listen();
    service.speak({ id: 'a', text }, window.listener);
    await window.ended;
    expect(elevenLabs.speak.mock.calls[0][0]).toBe('secret');
    service.settings.removeKey();
    expect(service.settings.hasKey()).toBe(false);
  });

  it('ends with the failure in plain words, and hides one that is not', async () => {
    const { service, local } = setup();
    const report = vi.spyOn(sentry, 'captureContained').mockImplementation(() => {});
    service.settings.save({ engine: 'local' });
    local.engine.speak
      .mockResolvedValueOnce(audio)
      .mockRejectedValueOnce(new VoiceError('Plain.'))
      .mockRejectedValueOnce(new Error('ENOENT /raw/path'));
    const first = listen();
    service.speak({ id: 'a', text }, first.listener);
    expect(await first.ended).toEqual({ id: 'a', error: 'Plain.' });
    expect(first.chunks).toHaveLength(1);
    const second = listen();
    service.speak({ id: 'b', text }, second.listener);
    expect((await second.ended).error).toBe('The voice stopped. Try again.');
    // Only the one nobody planned for is reported.
    expect(report.mock.calls).toEqual([[new Error('ENOENT /raw/path'), { surface: 'voice' }]]);
  });

  it('ends quietly on a stop, a newer request and a removal, sending no more audio', async () => {
    const { service, local } = setup();
    service.settings.save({ engine: 'local' });
    local.engine.speak.mockImplementation(
      (_job, _files, signal) =>
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    );
    const [first, second, third] = [listen(), listen(), listen()];
    service.speak({ id: 'a', text }, first.listener);
    service.speak({ id: 'b', text }, second.listener);
    expect(await first.ended).toEqual({ id: 'a', error: null });
    service.stop('a');
    service.stop('b');
    expect(await second.ended).toEqual({ id: 'b', error: null });
    service.speak({ id: 'c', text }, third.listener);
    await service.removeLocal();
    expect(await third.ended).toEqual({ id: 'c', error: null });
    expect(local.engine.stop).toHaveBeenCalledBefore(local.install.remove);
    expect([first, second, third].flatMap(({ chunks }) => chunks)).toEqual([]);
  });

  it('stops making audio once the window has closed', async () => {
    const { service, local } = setup();
    service.settings.save({ engine: 'local' });
    const window = listen();
    local.engine.speak.mockImplementation(async () => {
      window.close();
      return audio;
    });
    service.speak({ id: 'a', text }, window.listener);
    await vi.waitFor(() => expect(local.engine.speak).toHaveBeenCalled());
    await new Promise((resolve) => setImmediate(resolve));
    expect(local.engine.speak).toHaveBeenCalledTimes(1);
    expect(window.chunks).toEqual([]);
  });

  it('is registered where the settings and the reader call it', () => {
    const procedures = Object.keys(createAppRouter(() => null)._def.procedures);
    const voice = procedures.filter((name) => name.startsWith('voice.'));
    expect(voice.toSorted()).toEqual(
      [
        'cancelDownload',
        'downloadLocal',
        'elevenLabsKey',
        'localState',
        'removeElevenLabsKey',
        'removeLocal',
        'saveElevenLabsKey',
        'saveSettings',
        'settings',
        'speak',
        'stop',
        'voices',
      ].map((name) => `voice.${name}`),
    );
  });
});
