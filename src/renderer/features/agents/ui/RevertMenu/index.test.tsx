// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RevertMenu } from './index';

afterEach(cleanup);

async function pick(withCode: boolean, name: string) {
  const onRevert = vi.fn<(what: 'chat' | 'chat-and-code') => void>();
  const user = userEvent.setup();
  render(<RevertMenu withCode={withCode} onRevert={onRevert} />);
  await user.click(screen.getByRole('button', { name: 'Revert to this message' }));
  const offered = screen.getAllByRole('menuitem').map((item) => item.textContent);
  await user.click(screen.getByRole('menuitem', { name }));
  return { onRevert, offered };
}

describe('RevertMenu', () => {
  it('takes back only the chat', async () => {
    const { onRevert } = await pick(true, 'Revert chat');
    expect(onRevert).toHaveBeenCalledExactlyOnceWith('chat');
  });

  it('takes back the files too', async () => {
    const { onRevert } = await pick(true, 'Revert chat & code');
    expect(onRevert).toHaveBeenCalledExactlyOnceWith('chat-and-code');
  });

  it('leaves the files out where they cannot be taken back', async () => {
    const { offered } = await pick(false, 'Revert chat');
    expect(offered).toEqual(['Revert chat']);
  });
});
