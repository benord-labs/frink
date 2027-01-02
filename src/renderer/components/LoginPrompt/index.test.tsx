// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { LoginRequest } from '../../../shared/types/login';

const answer = vi.fn();
let tell: (requests: LoginRequest[]) => void = () => undefined;

// oxlint-disable-next-line anti-slop/no-module-mocking -- the tRPC client is the popup's only collaborator
vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({ client: { logins: { answer: { mutate: answer } } } }),
    logins: {
      requests: {
        useSubscription: (_input: undefined, { onData }: { onData: typeof tell }) => {
          tell = onData;
        },
      },
    },
  },
}));

import { LoginPrompt } from './index';

const request: LoginRequest = {
  id: 'one',
  askedBy: 'Pip',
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

function ask(...requests: Partial<LoginRequest>[]): void {
  act(() => tell(requests.map((one) => ({ ...request, ...one }))));
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = async (name: string) =>
  await act(async () => fireEvent.click(screen.getByRole('button', { name })));

beforeEach(() => {
  answer.mockReset().mockResolvedValue(undefined);
  render(<LoginPrompt />);
});

it('shows nothing until an agent asks, then the site and who asked', () => {
  expect(screen.queryByRole('dialog')).toBeNull();
  ask({});
  expect(screen.getByRole('dialog', { name: 'Sign in to corner-shop.example' })).toBeVisible();
  expect(
    screen.getByText(/^Pip needs to sign in here.*The AI can't see your password/),
  ).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('sends what was typed once both are there, and saves it unless told not to', async () => {
  ask({});
  expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
  type('Password', 'made-up-1');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  type('Email or username', 'sam@example.com');
  fireEvent.click(screen.getByRole('checkbox'));
  await press('Sign in');
  const login = { username: 'sam@example.com', password: 'made-up-1', save: false };
  expect(answer.mock.calls).toEqual([[{ id: 'one', login }]]);
});

it('gives no login on "Not now"', async () => {
  ask({});
  type('Password', 'made-up-1');
  await press('Not now');
  expect(answer.mock.calls).toEqual([[{ id: 'one', login: null }]]);
});

it('keeps nothing typed for one site when the next one asks', () => {
  ask({}, { id: 'two', host: 'other.example' });
  type('Password', 'made-up-1');
  ask({ id: 'two', host: 'other.example' });
  expect(screen.getByRole('dialog', { name: 'Sign in to other.example' })).toBeVisible();
  expect(screen.getByLabelText('Password')).toHaveValue('');
});

it('asks for the password alone where the site already has the name', async () => {
  ask({ asksUsername: false });
  expect(screen.queryByLabelText('Email or username')).toBeNull();
  type('Password', 'made-up-1');
  await press('Sign in');
  expect(answer).toHaveBeenCalledOnce();
});

it('says why, and can be sent again, when the login could not be used', async () => {
  answer.mockRejectedValueOnce(new Error('Nobody needs this login any more.'));
  ask({ asksUsername: false });
  type('Password', 'made-up-1');
  await press('Sign in');
  expect(screen.getByRole('alert')).toHaveTextContent('Nobody needs this login any more.');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});

it.each<[Partial<LoginRequest>, RegExp]>([
  [{ host: 'corner-sh0p.example', resembles: 'corner-shop.example' }, /Check the address/],
  [{ host: 'xn--crner-shop-r8g.example' }, /letters from another alphabet/],
  [{ sendsTo: 'elsewhere.example' }, /sends what you type to elsewhere\.example/],
  [{ isLocal: true }, /only see your password if an AI built this page/],
  [{ hasFailed: true }, /may not have worked/],
  [{ isNew: true, hasFailed: true }, /may not have taken the last one/],
  [{ isNew: true, replaces: true }, /Saving this one replaces it/],
])('warns before anything is typed: %o', (change, warning) => {
  ask(change);
  expect(screen.getByRole('alert')).toHaveTextContent(warning);
});

it('does not promise that the AI cannot see a password typed into a page it may have built', () => {
  ask({ isLocal: true });
  expect(screen.queryByText(/The AI can't see your password/)).toBeNull();
});

it('saves a login for a page on this computer only when told to', async () => {
  ask({ isLocal: true, asksUsername: false });
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  type('Password', 'made-up-1');
  await press('Sign in');
  expect(answer.mock.calls[0]?.[0]).toMatchObject({ login: { save: false } });
});

it('says so instead of offering to save where nothing would protect it', () => {
  ask({ canSave: false });
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByText(/won't save it/)).toBeVisible();
});

it('lets a new password be chosen, made and copied, and says that Frink sends the form', async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
  ask({ isNew: true, asksUsername: false });
  expect(
    screen.getByRole('dialog', { name: 'Choose a password for corner-shop.example' }),
  ).toBeVisible();
  expect(screen.getByText(/Frink enters it and sends the form\. The AI can't see/)).toBeVisible();
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'password');
  await press('Make a strong one');
  // Shown, as its owner has never seen it.
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'text');
  await press('Copy');
  const [[made]] = write.mock.calls;
  expect(made).toMatch(/^\w{6}-\w{6}-\w{6}$/);
  expect(screen.getByRole('button', { name: 'Copied' })).toBeVisible();
  await press('Use this password');
  const login = { username: '', password: made, save: true };
  expect(answer.mock.calls).toEqual([[{ id: 'one', login }]]);
  vi.unstubAllGlobals();
});

it('shows a typed new password only when asked to', async () => {
  ask({ isNew: true });
  type('New password', 'made-up-1');
  await press('Show');
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'text');
  await press('Hide');
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'password');
});
