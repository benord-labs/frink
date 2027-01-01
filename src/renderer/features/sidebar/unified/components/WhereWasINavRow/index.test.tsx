// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticedSwitch } from '../../../../../../shared/types/noticed';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { WhereWasINavRow } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});
afterEach(cleanup);

function open(known: NoticedSwitch) {
  const asked = vi.fn(async () => known);
  renderWithTrpc(<WhereWasINavRow />, asked);
  return asked;
}

describe('the way to Where was I', () => {
  it.each([
    [{ is: 'on', skips: null }, 'Where was I On'],
    [{ is: 'paused', until: null }, 'Where was I Paused'],
    [{ is: 'blocked', why: 'locked' }, 'Where was I On'],
    [{ is: 'blocked', why: 'crashed' }, 'Where was I Stopped'],
    [{ is: 'off' }, 'Where was I'],
  ] as const)('says whether it is on: %o', async (state, name) => {
    open({ state, madeUpSpeed: null });
    expect(await screen.findByRole('button', { name })).toBeInTheDocument();
  });

  it('is not there in a Frink with nothing to notice with', async () => {
    const asked = open(null);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });
});
