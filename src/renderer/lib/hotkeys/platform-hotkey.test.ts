// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isPrimaryChord, isFieldReservedChord } from './platform-hotkey';

describe('isFieldReservedChord', () => {
  const terminal = document.createElement('div');
  terminal.className = 'xterm';
  const input = terminal.appendChild(document.createElement('textarea'));
  const outside = document.createElement('textarea');

  it('reserves Ctrl-only chords and Ctrl+Shift+V paste inside the terminal off Mac', () => {
    expect(isFieldReservedChord('ctrl+b', input, false)).toBe(true);
    expect(isFieldReservedChord('ctrl+shift+v', input, false)).toBe(true);
    expect(isFieldReservedChord('ctrl+shift+p', input, false)).toBe(false);
    expect(isFieldReservedChord('ctrl+alt+arrowright', input, false)).toBe(false);
  });

  it('reserves only Ctrl+Shift+V paste in other text fields', () => {
    expect(isFieldReservedChord('ctrl+b', outside, false)).toBe(false);
    expect(isFieldReservedChord('ctrl+shift+v', outside, false)).toBe(true);
    expect(isFieldReservedChord('ctrl+shift+v', document.createElement('div'), false)).toBe(false);
  });

  it('reserves only Cmd+K on Mac, where it clears the terminal', () => {
    expect(isFieldReservedChord('cmd+k', input, true)).toBe(true);
    expect(isFieldReservedChord('cmd+k', outside, true)).toBe(false);
    expect(isFieldReservedChord('cmd+shift+k', input, true)).toBe(false);
    expect(isFieldReservedChord('ctrl+b', input, true)).toBe(false);
  });
});

describe('isPrimaryChord', () => {
  const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
    const e = new KeyboardEvent('keydown', { key: 'j', bubbles: true, ...init });
    let result: boolean | undefined;
    target.addEventListener(
      'keydown',
      (ev) => {
        if (ev instanceof KeyboardEvent) result = isPrimaryChord(ev, false);
      },
      { once: true },
    );
    target.dispatchEvent(e);
    return result;
  };

  it('is Cmd on Mac and Ctrl elsewhere, never both', () => {
    expect(isPrimaryChord(new KeyboardEvent('keydown', { key: 'j', metaKey: true }), true)).toBe(
      true,
    );
    expect(isPrimaryChord(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }), true)).toBe(
      false,
    );
    expect(press({ ctrlKey: true })).toBe(true);
    expect(press({ metaKey: true })).toBe(false);
    expect(press({ ctrlKey: true, metaKey: true })).toBe(false);
    expect(press({ ctrlKey: true, altKey: true, modifierAltGraph: true })).toBe(false);
  });

  it('never matches with Alt held, so Ctrl+Alt (and AltGr) chords pass through', () => {
    expect(press({ ctrlKey: true, altKey: true })).toBe(false);
    const cmdOpt = new KeyboardEvent('keydown', { key: 'j', metaKey: true, altKey: true });
    expect(isPrimaryChord(cmdOpt, true)).toBe(false);
  });

  it('rejects AltGr even when the platform reports it without Alt (Linux)', () => {
    const e = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true });
    Object.defineProperty(e, 'getModifierState', { value: (k: string) => k === 'AltGraph' });
    expect(isPrimaryChord(e, false)).toBe(false);
  });

  it('yields plain Ctrl chords typed in the terminal to the shell, but not Ctrl+Shift ones', () => {
    const terminal = document.body.appendChild(document.createElement('div'));
    terminal.className = 'xterm';
    const input = terminal.appendChild(document.createElement('textarea'));
    expect(press({ ctrlKey: true }, input)).toBe(false);
    expect(press({ ctrlKey: true, key: '+' }, input)).toBe(false);
    expect(press({ ctrlKey: true, shiftKey: true, key: 'J' }, input)).toBe(true);
    terminal.remove();
  });
});
