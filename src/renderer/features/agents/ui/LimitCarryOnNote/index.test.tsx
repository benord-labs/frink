// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LimitCarryOnNote } from '.';

afterEach(cleanup);

it('says why the chat went on by itself: a usage limit, or Frink closing', () => {
  const said = (limitCarryOn: { at: number; cause?: string }) =>
    render(<LimitCarryOnNote metadata={{ limitCarryOn }} />).container.textContent;
  expect(said({ at: 1 })).toMatch(/after reaching the usage limit\.$/);
  expect(said({ at: 1, cause: 'restart' })).toMatch(/after Frink closed\.$/);
});
