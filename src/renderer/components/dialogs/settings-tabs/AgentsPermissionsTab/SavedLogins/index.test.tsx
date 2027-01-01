// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const list = vi.fn();
const remove = vi.fn();

// oxlint-disable-next-line anti-slop/no-module-mocking -- the tRPC client is the list's only collaborator
vi.mock('../../../../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({ logins: { list: { invalidate: vi.fn() } } }),
    logins: {
      list: { useQuery: () => list() },
      delete: { useMutation: () => remove() },
    },
  },
}));

import { SavedLogins } from './index';

const mutate = vi.fn();
const saved = (host: string, username: string | null) => ({
  origin: `https://${host}`,
  host,
  username,
  savedAt: 1,
});

beforeEach(() => {
  mutate.mockReset();
  remove.mockReturnValue({ mutate, isPending: false, error: null });
  list.mockReturnValue({ data: [], error: null });
});

it('lists each site with its username and deletes the one chosen', () => {
  list.mockReturnValue({
    data: [saved('corner-shop.example', 'sam@example.com'), saved('other.example', null)],
    error: null,
  });
  render(<SavedLogins />);
  expect(screen.getByText('sam@example.com')).toBeVisible();
  expect(screen.getByText('This computer can no longer read it.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Delete the login for other.example' }));
  expect(mutate.mock.calls).toEqual([[{ origin: 'https://other.example' }]]);
});

it('never says there are none when they could not be read', () => {
  render(<SavedLogins />);
  expect(screen.getByText('No saved logins.')).toBeVisible();
  list.mockReturnValue({ data: undefined, error: new Error('locked') });
  render(<SavedLogins />);
  expect(screen.getByText('The saved logins could not be read.')).toBeVisible();
  list.mockReturnValue({ data: undefined, error: null });
  const { container } = render(<SavedLogins />);
  expect(container).toHaveTextContent('Loading…');
  expect(container).not.toHaveTextContent('No saved logins.');
});

it('says so when one could not be deleted', () => {
  remove.mockReturnValue({ mutate, isPending: false, error: new Error('locked') });
  render(<SavedLogins />);
  expect(screen.getByRole('alert')).toHaveTextContent('It could not be deleted.');
});
