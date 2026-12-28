// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it } from 'vitest';
import { pendingAccountAuthAtom } from '@/lib/atoms';
import { BOT_PROFILE } from '../../../../../shared/types/bot';
import { BotSignIn } from '.';

afterEach(cleanup);

it.each([
  [null, 'add'],
  ['Work', 'reauth'],
])('starts the Claude login with one button when the account is %s', (account, mode) => {
  const store = createStore();
  render(
    <Provider store={store}>
      <BotSignIn profile={BOT_PROFILE} account={account} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole('button'));
  expect(store.get(pendingAccountAuthAtom)).toMatchObject({ mode, provider: 'claude-code' });
});
