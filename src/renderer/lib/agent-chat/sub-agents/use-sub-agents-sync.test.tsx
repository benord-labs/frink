// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { renderWithTrpc } from '../../test-utils/render-with-trpc';
import { trpc } from '../../trpc';
import { useSubAgentsSync } from './use-sub-agents-sync';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../test-utils/fake-main');
  return installFakeMain();
});

afterEach(cleanup);

function Sync() {
  useSubAgentsSync();
  return <p>{trpc.subAgents.byChat.useQuery({ chatId: 'c1' }).data?.state}</p>;
}

it('reads a sub-agent again when main says it changed', async () => {
  let state = 'working';
  renderWithTrpc(<Sync />, async () => ({ state }));
  await screen.findByText('working');

  state = 'done';
  main.send('sub-agents:changed', {});
  await screen.findByText('done');
});
