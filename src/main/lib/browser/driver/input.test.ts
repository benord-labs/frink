import { describe, expect, it, vi } from 'vitest';
import type { CdpParams } from '../types';
import type { ResolvedPoint } from './actionability';
import { BrowserCdp } from './cdp-session';
import { isSecretField } from './dom-hints';
import { replayWire } from './fixtures';
import { dragTo, FIELD_STATE, keyEvents } from './input';

describe('keyEvents', () => {
  it('types Enter as a carriage return with its key code', () => {
    expect(keyEvents('Enter', [], 'linux').down).toEqual({
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      modifiers: 0,
      text: '\r',
      unmodifiedText: '\r',
    });
  });

  it('maps ControlOrMeta to Cmd with an editing command on macOS and to Ctrl elsewhere', () => {
    const mac = keyEvents('a', ['ControlOrMeta'], 'darwin').down;
    expect(mac).toMatchObject({ type: 'rawKeyDown', modifiers: 4, commands: ['selectAll'] });
    expect(mac).not.toHaveProperty('text');

    for (const platform of ['win32', 'linux'] as const) {
      const other = keyEvents('a', ['ControlOrMeta'], platform).down;
      expect(other).toMatchObject({ type: 'rawKeyDown', modifiers: 2, code: 'KeyA' });
      expect(other).not.toHaveProperty('commands');
    }
    expect(keyEvents('z', ['Meta', 'Shift'], 'darwin').down.commands).toEqual(['redo']);
  });

  it('shifts letters, accepts common aliases and rejects unknown key names', () => {
    expect(keyEvents('a', ['Shift'], 'linux').down).toMatchObject({
      key: 'A',
      text: 'A',
      modifiers: 8,
    });
    expect(keyEvents('Esc', [], 'linux').down).toMatchObject({
      key: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    expect(keyEvents('F5', [], 'linux').down).toMatchObject({
      key: 'F5',
      windowsVirtualKeyCode: 116,
    });
    expect(() => keyEvents('Hyper', [], 'linux')).toThrow(/Unknown key "Hyper"/);
  });
});

describe('isSecretField', () => {
  it('masks a password shown as text, and token or key fields, but not ordinary ones', () => {
    const field = (attributes: Record<string, string>) =>
      isSecretField(new Map(Object.entries(attributes)));
    expect(field({ type: 'text', autocomplete: 'current-password' })).toBe(true);
    expect(field({ type: 'text', autocomplete: 'new-password' })).toBe(true);
    expect(field({ type: 'text', name: 'user_password' })).toBe(true);
    expect(field({ type: 'text', id: 'api-key' })).toBe(true);
    expect(field({ type: 'text', name: 'passenger' })).toBe(false);
    expect(field({ type: 'email', name: 'email' })).toBe(false);
  });

  type FakeField = { nodeType: 1; tagName: 'INPUT'; type: 'text'; name: string; id: string };
  // The in-page check typing runs; it must agree with the snapshot's isSecretField.
  const inPageState: (this: FakeField) => string = new Function(
    'document',
    `return ${FIELD_STATE}`,
  )({ body: null });
  const inPage = (name: string) =>
    inPageState.call({ nodeType: 1, tagName: 'INPUT', type: 'text', name, id: '' }) === 'secret';

  // A passwordless login's field holds an email address, not a secret, so it stays readable.
  it.each([
    ['newPassword', true],
    ['userPassword', true],
    ['accessToken', true],
    ['userAPIKey', true],
    ['apiKey', true],
    ['otpCode', true],
    ['cardNumber', true],
    ['NEW_PASSWORD', true],
    ['refresh-token', true],
    ['password2', true],
    ['userIDPassword', true],
    ['PASSWORDConfirm', true],
    ['passphrase', true],
    ['newpassword', true],
    ['confirmpasswd', true],
    ['userPasscode', true],
    ['passwordless-login-email', false],
    ['passwordlessLoginEmail', false],
    ['tokenizerOptions', false],
    ['secretary', false],
    ['bypassMode', false],
    ['compass', false],
  ])(
    'reads the name %s by its word parts: secret %s, in the snapshot and in the page',
    (name, secret) => {
      expect(
        isSecretField(
          new Map([
            ['type', 'text'],
            ['name', name],
          ]),
        ),
      ).toBe(secret);
      expect(inPage(name)).toBe(secret);
    },
  );
});

describe('dragTo', () => {
  const point = (x: number): ResolvedPoint => ({
    x,
    y: 10,
    node: null,
    box: null,
    label: `at ${x}`,
  });

  it('still drops an HTML drag whose press and moves take longer than the interception wait', async () => {
    vi.useFakeTimers();
    try {
      const fake = replayWire([], async (method) =>
        method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : {},
      );
      const cdp = new BrowserCdp(fake.wire);
      const sent: string[] = [];
      let moves = 0;
      // A busy page: every move takes 300 ms, and the drag starts after the last one.
      const dispatch = async (_method: string, params: CdpParams) => {
        sent.push(String(params.type));
        if (params.type !== 'mouseMoved' || params.buttons !== 1) return;
        await new Promise((resolve) => setTimeout(resolve, 300));
        moves += 1;
        if (moves === 5) {
          setTimeout(
            () => fake.handlers.message('Input.dragIntercepted', { data: { items: [] } }),
            50,
          );
        }
      };
      const dragging = dragTo(cdp, dispatch, point(10), point(90), { down: null });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await dragging).toBe('html5');
      expect(sent).toContain('drop');
    } finally {
      vi.useRealTimers();
    }
  });
});
