import { expect, it } from 'vitest';
import { shadeFrame } from './shade-frame';

it('fades above the message box and is solid behind it', () => {
  const { height, fade } = shadeFrame(100, '#050505');
  const solidFrom = Number(fade.match(/([0-9]+)px/)?.[1]);
  const above = height - 100;
  expect(above).toBeGreaterThan(0);
  expect(solidFrom).toBeGreaterThanOrEqual(above);
  expect(solidFrom - above).toBeLessThan(8);
  expect(fade).toContain('#05050500');
});
