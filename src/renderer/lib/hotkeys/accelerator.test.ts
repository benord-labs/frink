import { describe, expect, it } from 'vitest';
import { acceleratorKeys, toAccelerator } from './accelerator';

describe('toAccelerator', () => {
  it.each([
    ['opt+space', true, 'Alt+Space'],
    ['cmd+shift+k', true, 'Cmd+Shift+K'],
    ['ctrl+opt+minus', false, 'Ctrl+Alt+-'],
    ['ctrl+plus', false, 'Ctrl+Plus'],
    ['opt+↑', true, 'Alt+Up'],
  ])('writes %s the way Electron reads it', (hotkey, isMac, expected) => {
    expect(toAccelerator(hotkey, isMac)).toBe(expected);
  });

  it.each([
    ['shift+k', true],
    ['/', true],
    ['cmd+k', false],
  ])('refuses %s, which other apps need', (hotkey, isMac) => {
    expect(toAccelerator(hotkey, isMac)).toBeNull();
  });
});

it('gives the display helpers back the names they know', () => {
  expect(acceleratorKeys('Alt+Up')).toEqual(['opt', '↑']);
  expect(acceleratorKeys('Ctrl+Alt+Space')).toEqual(['Ctrl', 'opt', 'Space']);
});
