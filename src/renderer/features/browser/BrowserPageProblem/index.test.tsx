// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserLoadError, BrowserPageState } from '../../../../shared/types/browser';
import { BrowserPageProblem } from '.';

function failedPage(loadError: BrowserLoadError): BrowserPageState {
  return {
    pageId: 'p1',
    url: loadError.url,
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: null,
    controller: { kind: 'none' },
    caption: null,
    loadError,
  };
}

afterEach(cleanup);

describe('BrowserPageProblem', () => {
  it('says in plain words why a local page did not load, and retries it', () => {
    const onRetry = vi.fn();
    const refused = {
      code: -102,
      description: 'ERR_CONNECTION_REFUSED',
      url: 'http://localhost:5173/',
    };
    render(<BrowserPageProblem page={failedPage(refused)} onRetry={onRetry} />);
    expect(screen.getByText("This page didn't load")).toBeInTheDocument();
    expect(
      screen.getByText(/If it's your dev server, check that it's running/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('names a missing address differently from a site that is down', () => {
    const missing = {
      code: -105,
      description: 'ERR_NAME_NOT_RESOLVED',
      url: 'https://exmple.com/',
    };
    render(<BrowserPageProblem page={failedPage(missing)} onRetry={vi.fn()} />);
    expect(
      screen.getByText("This address couldn't be found. Check it for typos."),
    ).toBeInTheDocument();
  });
});
