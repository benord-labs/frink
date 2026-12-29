import { expect, it } from 'vitest';
import { autoModeLabel } from './index';

it('says whether Auto is on, and only when it can be used', () => {
  expect(autoModeLabel(true, true)).toBe('Auto on');
  expect(autoModeLabel(false, true)).toBe('Auto off');
  expect(autoModeLabel(true, false)).toBe('Auto unavailable');
});
