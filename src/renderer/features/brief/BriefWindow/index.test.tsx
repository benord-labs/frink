// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BRIEF_SHOWN } from '../../../../shared/types/brief';
import { BriefWindow } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

it('turns to Talk and back without losing what was typed for a chat', async () => {
  const brief = { hide: vi.fn(), show: vi.fn(), resize: vi.fn(), setPending: vi.fn() };
  Object.assign(window.desktopApi, { brief });
  const empty = { needs: [], older: [], working: [], finished: [], unfinished: [], quiet: [] };
  renderWithTrpc(<BriefWindow />, async ({ path }) => {
    if (path === 'brief.read') return { ...empty, writing: false };
    if (path === 'brief.look') return { picture: null, problem: null, sends: [] };
    return path === 'brief.answers' ? [] : null;
  });
  await userEvent.type(await screen.findByRole('textbox'), 'Half a thought');
  await userEvent.click(screen.getByRole('button', { name: 'Talk' }));
  expect(brief.show).toHaveBeenCalledExactlyOnceWith('talk');
  act(() => main.send(BRIEF_SHOWN, { view: 'talk' }));
  expect(screen.getByRole('main', { name: 'Talk to Frink' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  act(() => main.send(BRIEF_SHOWN, { view: 'brief' }));
  expect(screen.queryByRole('main', { name: 'Talk to Frink' })).not.toBeInTheDocument();
  expect(await screen.findByRole('textbox')).toHaveValue('Half a thought');
});
