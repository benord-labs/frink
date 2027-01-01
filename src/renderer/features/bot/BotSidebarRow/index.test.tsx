// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BOT_PROFILE } from '../../../../shared/types/bot';
import { BotSidebarRow } from './index';

afterEach(cleanup);

describe('BotSidebarRow', () => {
  it('says in words what its face and dot show', () => {
    render(
      <BotSidebarRow profile={BOT_PROFILE} mood="asleep" needsYou isActive onClick={() => {}} />,
    );
    const row = screen.getByRole('button', { name: 'Pip, asleep, needs you' });
    expect(row.getAttribute('aria-current')).toBe('page');
  });
});
