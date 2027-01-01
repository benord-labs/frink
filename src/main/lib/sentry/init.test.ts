import type { ElectronMainOptions } from '@sentry/electron/main';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureMessage: vi.fn(),
  init: vi.fn(),
  offline: vi.fn((base: ElectronMainOptions['transport']) => base),
  send: vi.fn(),
  transport: vi.fn(),
  scopeSetContext: vi.fn(),
}));

vi.mock('@sentry/electron/main', () => ({
  additionalContextIntegration: vi.fn(() => ({})),
  captureException: vi.fn(),
  captureMessage: mocks.captureMessage,
  childProcessIntegration: vi.fn(() => ({})),
  electronBreadcrumbsIntegration: vi.fn(() => ({})),
  electronContextIntegration: vi.fn(() => ({})),
  init: mocks.init,
  makeElectronOfflineTransport: mocks.offline,
  makeElectronTransport: mocks.transport,
  onUncaughtExceptionIntegration: vi.fn(() => ({})),
  onUnhandledRejectionIntegration: vi.fn(() => ({})),
  sentryMinidumpIntegration: vi.fn(() => ({})),
  setContext: vi.fn(),
  withScope: vi.fn((callback: (scope: { setContext: typeof mocks.scopeSetContext }) => void) =>
    callback({ setContext: mocks.scopeSetContext }),
  ),
}));
vi.mock('electron', () => ({
  app: { getVersion: vi.fn(() => 'test-version'), isPackaged: true },
}));
vi.mock('electron-log', () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('../../constants', () => ({ IS_DEV: false }));
vi.unmock('./init');

import { captureMainDiagnosticMessage, initSentry, tagNativeOomEvent } from './init';

describe('captureMainDiagnosticMessage', () => {
  let beforeSend: NonNullable<ElectronMainOptions['beforeSend']>;
  let sendTo: NonNullable<ElectronMainOptions['transport']>;
  beforeAll(() => {
    vi.stubEnv('MAIN_VITE_SENTRY_DSN', 'https://public@example.invalid/1');
    initSentry();
    ({ beforeSend, transport: sendTo } = mocks.init.mock.calls[0][0]);
  });

  it('sends a native crash without its memory file', () => {
    const hint = {
      attachments: [
        { attachmentType: 'event.minidump' as const, filename: 'a', data: new Uint8Array(8) },
      ],
    };
    const sent = beforeSend({ type: undefined, platform: 'native' }, hint);
    expect(sent).toMatchObject({ message: 'unknown crashed at an unknown place' });
    expect(hint.attachments).toEqual([]);
  });

  it('sends a report kept from before without the file it was kept with', () => {
    mocks.transport.mockReturnValue({ send: mocks.send, flush: vi.fn() });
    const file = { type: 'attachment', filename: 'a', length: 8 } as const;
    const event = { platform: 'native' as const, message: undefined };
    const kept = [{ type: 'event' } as const, event] satisfies [object, object];
    void sendTo({ url: 'https://example.invalid', recordDroppedEvent: vi.fn() }).send([
      { event_id: '1', sent_at: '' },
      [kept, [{ ...file, attachment_type: 'event.minidump' }, new Uint8Array(8)]],
    ]);
    expect(mocks.send).toHaveBeenCalledWith([{ event_id: '1', sent_at: '' }, [kept]]);
    expect(event.message).toBe('unknown crashed at an unknown place');
  });

  it('tags a native crash event that carries a Chromium OOM crash key', () => {
    const tagged = tagNativeOomEvent({
      type: undefined,
      platform: 'native',
      contexts: {
        electron: {
          'crashpad.process_type': 'renderer',
          'crashpad.electron.v8-oom.location': 'CALL_AND_RETRY_LAST',
        },
      },
      tags: { 'event.process': 'renderer' },
    });

    expect(tagged.tags).toEqual({
      'event.process': 'renderer',
      oom: 'confirmed',
      oom_evidence: 'crashpad_oom_key',
    });
    expect(
      tagNativeOomEvent({ type: undefined, contexts: { electron: { crashed_url: 'app://x' } } })
        .tags,
    ).toBeUndefined();
    expect(
      tagNativeOomEvent({
        type: undefined,
        platform: 'native',
        contexts: {
          electron: { 'crashpad.ptype': 'gpu-process', 'crashpad.page-allocator-mapped-size': '1' },
        },
      }).tags,
    ).toBeUndefined();
    expect(
      tagNativeOomEvent({
        type: undefined,
        platform: 'javascript',
        contexts: {
          electron: { 'crashpad.ptype': 'renderer', 'crashpad.page-allocator-mapped-size': '1' },
        },
      }).tags,
    ).toBeUndefined();
  });

  it('clears inherited runtime context when an incident has no snapshot', () => {
    captureMainDiagnosticMessage('previous session ended', 'error', { classification: 'unclean' });

    expect(mocks.scopeSetContext).toHaveBeenCalledWith('frink_runtime', null);
    expect(mocks.captureMessage).toHaveBeenCalledWith('previous session ended', {
      level: 'error',
      tags: { classification: 'unclean' },
    });
  });
});
