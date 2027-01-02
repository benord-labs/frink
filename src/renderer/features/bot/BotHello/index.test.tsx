// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOT_PROFILE } from '../../../../shared/types/bot';
import { BotHello } from './index';

afterEach(cleanup);

describe('BotHello', () => {
  it('says its name and sends the suggestion that was picked', () => {
    const onSay = vi.fn();
    render(<BotHello profile={{ ...BOT_PROFILE, name: 'Momo' }} onSay={onSay} />);
    expect(screen.getByRole('heading', { name: 'Hi, I’m Momo.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Find me a cheap flight' }));
    expect(onSay).toHaveBeenCalledExactlyOnceWith('Find me a cheap flight');
  });

  it('smiles for a moment when poked', () => {
    vi.useFakeTimers();
    const { container } = render(<BotHello profile={BOT_PROFILE} onSay={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Say hi to Pip' }));
    expect(container.querySelector('[data-mood="done"]')).not.toBeNull();
    vi.useRealTimers();
  });

  it('keeps its smile when a poke wakes it to a question that waits', () => {
    const at = (mood: 'asleep' | 'needs_you') => (
      <BotHello profile={BOT_PROFILE} mood={mood} onSay={() => {}} />
    );
    const { container, rerender } = render(at('asleep'));
    fireEvent.click(screen.getByRole('button', { name: 'Say hi to Pip' }));
    rerender(at('needs_you'));
    expect(container.querySelector('[data-mood="done"]')).not.toBeNull();
  });
});
