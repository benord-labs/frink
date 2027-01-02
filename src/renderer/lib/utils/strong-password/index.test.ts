// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { strongPassword } from './index';

it('makes a new one each time, with everything sites ask for', () => {
  const made = Array.from({ length: 200 }, strongPassword);
  expect(new Set(made).size).toBe(200);
  for (const password of made) {
    expect(password).toMatch(/^[a-zA-Z2-9]{6}-[a-zA-Z2-9]{6}-[a-zA-Z2-9]{6}$/);
    for (const kind of [/[a-z]/, /[A-Z]/, /\d/]) expect(password).toMatch(kind);
  }
});
