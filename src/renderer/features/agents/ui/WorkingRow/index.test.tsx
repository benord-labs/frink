// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it } from 'vitest';
import { providerRetryTextAtomFamily } from '../../../../lib/stores/active-transport-registry';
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
});
