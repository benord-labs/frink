// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FrinkLogo } from './FrinkLogo';

afterEach(cleanup);

describe('FrinkLogo', () => {
  it('uses role=img and a decorative label on an image', () => {
    render(<FrinkLogo />);
    const el = screen.getByRole('img', { name: 'Frink' });
    expect(el).not.toHaveAttribute('tabIndex');
  });
});
