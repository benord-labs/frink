// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it } from 'vitest';
import {
  providerRetryTextAtomFamily,
  runStartedAtAtomFamily,
} from '../../../../lib/stores/active-transport-registry';
import { messageAtomFamily } from '../../stores/message-store';
import { WorkingRow } from './index';

afterEach(cleanup);

describe('WorkingRow', () => {
  it('names a provider retry beside the timer until the retry clears', () => {
    const store = createStore();
    const retryText = providerRetryTextAtomFamily('sub-1');
    store.set(retryText, 'Claude is busy, trying again (2 of 10)');
    const { container } = render(
      <Provider store={store}>
        <WorkingRow subChatId="sub-1" isStreaming />
      </Provider>,
    );

    expect(container).toHaveTextContent('Working… · Claude is busy, trying again (2 of 10)');
    act(() => store.set(retryText, null));
    expect(container).toHaveTextContent(/^Working…$/);
  });

  it('keeps counting from the start of the run when the chat is reopened', () => {
    const store = createStore();
    store.set(runStartedAtAtomFamily('sub-1'), Date.now() - 120_500);
    const { container } = render(
      <Provider store={store}>
        <WorkingRow subChatId="sub-1" messageId="msg-live" isStreaming />
      </Provider>,
    );
    expect(container).toHaveTextContent('Working for 2m');
  });

  it('counts from the start of the turn a wake burst carries on', () => {
    const store = createStore();
    store.set(messageAtomFamily('msg-burst'), {
      id: 'msg-burst',
      role: 'assistant',
      metadata: { startedAt: Date.now() - 120_500 },
    });
    const { container } = render(
      <Provider store={store}>
        <WorkingRow subChatId="sub-1" messageId="msg-burst" isStreaming />
      </Provider>,
    );
    expect(container).toHaveTextContent('Working for 2m');
  });
});
