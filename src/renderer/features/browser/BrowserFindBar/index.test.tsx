// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPageState } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createBrowserActions } from '@/lib/browser/browser-actions';
import type { FindClient } from '@/lib/browser/find/use-page-find';
import { useFinding } from '@/lib/browser/find/use-finding';
import { useBrowserKeys } from '@/lib/browser/keys/browser-keys';
import { isMacOS } from '@/lib/utils/platform';
import { BrowserMenu } from '../BrowserMenu';
import { BrowserPanelFrame } from '../BrowserPanelFrame';
import { BrowserFindBar } from './index';

// The app's client needs the preload bridge to load; these tests pass their own.
vi.hoisted(() =>
  Object.assign(window, { electronTRPC: { sendMessage: () => {}, onMessage: () => {} } }),
);

const page = (pageId: string, url = 'https://a.dev/'): BrowserPageState => ({
  pageId,
  url,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  crashed: false,
  errorCount: 0,
  ownerSubChatId: null,
  controller: { kind: 'none' },
  caption: null,
});

function fakeClient() {
  return {
    find: vi.fn<FindClient['find']>(async () => ({ current: 1, total: 3 })),
    stop: vi.fn<FindClient['stop']>(async () => undefined),
  };
}

type PanelProps = { client: FindClient; shown: BrowserPageState; onExit?: () => void };

function Panel({ client, shown, onExit = vi.fn() }: PanelProps) {
  const finding = useFinding(shown.pageId);
  useBrowserKeys('c1', true, finding.open);
  return (
    <TooltipProvider>
      <BrowserPanelFrame chatId="c1" fullScreen escapeBlocked={false} onExit={onExit}>
        <input aria-label="Address" />
        <BrowserMenu
          page={shown}
          pageCount={1}
          emulation={{}}
          actions={createBrowserActions('c1')}
          onFind={finding.open}
        />
        <BrowserFindBar chatId="c1" page={shown} finding={finding} client={client} />
      </BrowserPanelFrame>
    </TooltipProvider>
  );
}

const field = () => screen.getByRole('textbox', { name: 'Find on this page' });
const pressFind = () =>
  fireEvent.keyDown(screen.getByLabelText('Address'), {
    key: 'f',
    code: 'KeyF',
    metaKey: isMacOS(),
    ctrlKey: !isMacOS(),
  });

afterEach(cleanup);

describe('finding on the page', () => {
  it('opens on its key, counts the matches, and steps with Enter and Shift+Enter', async () => {
    const client = fakeClient();
    render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    expect(field()).toHaveFocus();
    fireEvent.change(field(), { target: { value: 'price' } });
    expect(await screen.findByText('1 of 3')).toBeInTheDocument();
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    const search = { chatId: 'c1', pageId: 'p1', text: 'price' };
    expect(client.find.mock.calls).toEqual([
      [{ ...search, forward: true }],
      [{ ...search, forward: true }],
      [{ ...search, forward: false }],
    ]);
  });

  it('takes the cursor back to the field when asked again', () => {
    render(<Panel client={fakeClient()} shown={page('p1')} />);
    pressFind();
    screen.getByLabelText('Address').focus();
    pressFind();
    expect(field()).toHaveFocus();
  });

  it('leaves Enter to a button it is pressed on, and to a word still being composed', async () => {
    const client = fakeClient();
    render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    fireEvent.change(field(), { target: { value: 'price' } });
    await screen.findByText('1 of 3');
    const previous = screen.getByRole('button', { name: 'Previous match' });
    expect(fireEvent.keyDown(previous, { key: 'Enter' })).toBe(true);
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(client.find).toHaveBeenCalledOnce();
  });

  it('keeps the count of the last word typed when an earlier one answers late', async () => {
    const client = fakeClient();
    let answerLate: (result: { current: number; total: number }) => void = () => undefined;
    client.find.mockReturnValueOnce(new Promise((resolve) => void (answerLate = resolve)));
    render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    fireEvent.change(field(), { target: { value: 'p' } });
    fireEvent.change(field(), { target: { value: 'price' } });
    await screen.findByText('1 of 3');
    await act(async () => answerLate({ current: 7, total: 9 }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
  });

  it('shows no old count once a search fails, or back on a page that was left', async () => {
    const client = fakeClient();
    const { rerender } = render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    fireEvent.change(field(), { target: { value: 'price' } });
    await screen.findByText('1 of 3');
    client.find.mockRejectedValueOnce(new Error('The page has gone'));
    fireEvent.change(field(), { target: { value: 'prices' } });
    await waitFor(() => expect(screen.queryByText('1 of 3')).not.toBeInTheDocument());
    fireEvent.keyDown(field(), { key: 'Enter' });
    await screen.findByText('1 of 3');
    rerender(<Panel client={client} shown={page('p1', 'https://a.dev/next')} />);
    rerender(<Panel client={client} shown={page('p1')} />);
    expect(screen.queryByText('1 of 3')).not.toBeInTheDocument();
  });

  it('says so when nothing matches, and ends the search once the field is empty', async () => {
    const client = fakeClient();
    client.find.mockResolvedValue({ current: 0, total: 0 });
    render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    fireEvent.change(field(), { target: { value: 'zebra' } });
    expect(await screen.findByText('No matches')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next match' })).toHaveAttribute('aria-disabled');
    fireEvent.change(field(), { target: { value: '' } });
    expect(screen.queryByText('No matches')).not.toBeInTheDocument();
    expect(client.stop).toHaveBeenLastCalledWith({ chatId: 'c1', pageId: 'p1', focus: false });
  });

  it('closes on Escape without leaving full screen, and gives the page the keyboard', () => {
    const client = fakeClient();
    const onExit = vi.fn();
    const stopAgent = vi.fn();
    window.addEventListener('keydown', stopAgent);
    render(<Panel client={client} shown={page('p1')} onExit={onExit} />);
    pressFind();
    fireEvent.keyDown(field(), { key: 'Escape' });
    window.removeEventListener('keydown', stopAgent);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(client.stop).toHaveBeenCalledWith({ chatId: 'c1', pageId: 'p1', focus: true });
    expect(onExit).not.toHaveBeenCalled();
    expect(stopAgent).not.toHaveBeenCalled();
  });

  it('drops the count when the page moves on, and closes on another page for good', async () => {
    const client = fakeClient();
    const { rerender } = render(<Panel client={client} shown={page('p1')} />);
    pressFind();
    fireEvent.change(field(), { target: { value: 'price' } });
    await screen.findByText('1 of 3');
    rerender(<Panel client={client} shown={page('p1', 'https://a.dev/next')} />);
    expect(screen.queryByText('1 of 3')).not.toBeInTheDocument();
    rerender(<Panel client={client} shown={page('p2')} />);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(client.stop).toHaveBeenLastCalledWith({ chatId: 'c1', pageId: 'p1', focus: false });
    rerender(<Panel client={client} shown={page('p1')} />);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('opens from the menu with the cursor in its field', async () => {
    render(<Panel client={fakeClient()} shown={page('p1')} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More browser options' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Find on this page' }));
    await waitFor(() => expect(field()).toHaveFocus());
  });
});
