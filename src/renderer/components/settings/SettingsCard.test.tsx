// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsCard } from './SettingsCard';

afterEach(cleanup);

describe('SettingsCard', () => {
  it('renders children inside a container', () => {
    render(
      <SettingsCard>
        <span data-testid="content">Card body</span>
      </SettingsCard>,
    );
    expect(screen.getByTestId('content').textContent).toBe('Card body');
  });

  it('applies rounded border styling', () => {
    const { container } = render(<SettingsCard>body</SettingsCard>);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('rounded-xl');
    expect(wrapper.className).toContain('border');
  });
});
