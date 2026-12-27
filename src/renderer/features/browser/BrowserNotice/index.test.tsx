// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserDownloadEntry, BrowserPageState } from '../../../../shared/types/browser';
import { BrowserNotice } from '.';

function page(externalLink: string | null = null): BrowserPageState {
  return {
    pageId: 'p1',
    url: 'http://localhost:5173/',
    title: 'Signup',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: null,
    controller: { kind: 'none' },
    caption: null,
    externalLink,
  };
}

function download(at: number): BrowserDownloadEntry {
  return { id: `d${at}`, name: 'report.pdf', path: '/dl/report.pdf', status: 'done', at };
}

const actions = () => ({ answerExternalLink: vi.fn(), showDownload: vi.fn() });

afterEach(cleanup);

describe('BrowserNotice', () => {
  it('asks before a link opens another app, and offers Open only when Frink can open it', () => {
    const answer = actions();
    render(<BrowserNotice page={page('mailto:ada@example.com')} downloads={[]} actions={answer} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(answer.answerExternalLink.mock.calls).toEqual([
      ['p1', true],
      ['p1', false],
    ]);
    cleanup();

    render(<BrowserNotice page={page('tel:+441234')} downloads={[]} actions={answer} />);
    expect(screen.getByText(/can't open it from here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
  });

  it('names the site a web link opens in the browser, and says so for an email link in another app', () => {
    render(<BrowserNotice page={page('https://ebay.com/')} downloads={[]} actions={actions()} />);
    expect(screen.getByText('Open ebay.com in your browser?')).toBeInTheDocument();
    cleanup();
    const long = `https://ebay.com@www.ebay.com.${'a'.repeat(50)}.evil.example/`;
    render(<BrowserNotice page={page(long)} downloads={[]} actions={actions()} />);
    const question = screen.getByText(/^Open …a+\.evil\.example in your browser\?$/);
    expect(question).not.toHaveTextContent('ebay');
    cleanup();
    render(<BrowserNotice page={page('mailto:a@b.c')} downloads={[]} actions={actions()} />);
    expect(screen.getByText('This link opens another app. Open it?')).toBeInTheDocument();
  });

  it('shows a fresh download with Show in folder, but not one that finished long ago', () => {
    const answer = actions();
    const fresh = download(Date.now());
    render(<BrowserNotice page={page()} downloads={[fresh]} actions={answer} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
    expect(answer.showDownload).toHaveBeenCalledWith(fresh.id);
    cleanup();

    render(
      <BrowserNotice page={page()} downloads={[download(Date.now() - 9_000)]} actions={answer} />,
    );
    expect(screen.queryByText('Downloaded report.pdf')).not.toBeInTheDocument();
  });
});
