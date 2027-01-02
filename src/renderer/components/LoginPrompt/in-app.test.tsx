// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { LoginRequest } from '../../../shared/types/login';

type Tell = (requests: LoginRequest[]) => void;
/** A part of the API, or a call of it: either way something that can be read further. */
type Api = () => void;
const subscribed = vi.hoisted(() => new Map<string, Tell>());

/* oxlint-disable anti-slop/no-module-mocking -- the app's root starts everything, and here only
   what it lays over its pages counts */
vi.mock('../../lib/trpc', () => {
  const answers = new Map<string, () => object>([
    ['useQuery', () => ({ data: undefined })],
    ['useMutation', () => ({ mutate: () => undefined })],
    ['query', () => new Promise(() => undefined)],
    ['subscribe', () => ({ unsubscribe: () => undefined })],
  ]);
  const Provider = ({ children }: { children: ReactNode }) => children;
  // Any procedure there is or will be, by its path.
  const api = (path: string[]): Api =>
    new Proxy(() => undefined, {
      get: (_target, key) => (key === 'Provider' ? Provider : api([...path, String(key)])),
      apply: (_target, _this, args) => {
        const name = path.at(-1) ?? '';
        if (name === 'useSubscription') subscribed.set(path.join('.'), args[1]?.onData);
        return answers.get(name)?.() ?? api(path);
      },
    });
  return { trpc: api([]), trpcClient: api([]) };
});
vi.mock('../../features/layout/agents-layout', () => ({ AgentsLayout: () => 'The open page' }));
// It reads the colours of the app's stylesheet, which is not loaded here.
vi.mock('../../lib/themes/theme-effects', () => ({
  ThemeEffects: ({ children }: { children: ReactNode }) => children,
}));
// Its opening animation outlives the test.
vi.mock('../WelcomeSplash', () => ({ WelcomeSplash: () => null }));
vi.mock('../../features/code-editor', () => ({ UnsavedChangesPrompt: () => null }));
/* oxlint-enable anti-slop/no-module-mocking */

import { App } from '../../App';

it('asks for a login over whatever page is open', async () => {
  render(<App />);
  expect(await screen.findByText('The open page')).toBeInTheDocument();
  const request = {
    id: 'one',
    askedBy: 'Your agent',
    host: 'corner-shop.example',
    resembles: null,
    sendsTo: null,
    isLocal: false,
    isNew: false,
    replaces: false,
    asksUsername: true,
    hasFailed: false,
    canSave: true,
  };
  act(() => subscribed.get('logins.requests.useSubscription')?.([request]));
  expect(screen.getByRole('dialog', { name: 'Sign in to corner-shop.example' })).toBeVisible();
});
