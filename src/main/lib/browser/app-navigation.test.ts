import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { installAppNavigation } from './app-navigation';

const ORIGIN = 'http://localhost:4321';

function harness() {
  const events = new EventEmitter();
  const loadURL = vi.fn(async () => undefined);
  const report = vi.fn<(url: string) => void>();
  const nothingToShow = vi.fn<(url: string) => void>();
  const openLink = installAppNavigation({ on: events.on.bind(events), loadURL }, ORIGIN, {
    link: report,
    nothingToShow,
  });
  /** True when the page was kept from going there. */
  const stopped = (kind: string, url: string, isMainFrame = true) => {
    const event = { url, isMainFrame, preventDefault: vi.fn() };
    events.emit(kind, event);
    return event.preventDefault.mock.calls.length > 0;
  };
  const loaded = () => events.emit('did-navigate');
  return { loadURL, report, nothingToShow, openLink, stopped, loaded };
}

describe('installAppNavigation', () => {
  it('lets the app move around its own origin', () => {
    const { stopped, report } = harness();
    expect(stopped('will-navigate', `${ORIGIN}/stock`)).toBe(false);
    expect(stopped('will-redirect', `${ORIGIN}/login`)).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });

  it.each([
    ['a link to another site', 'will-navigate', 'https://example.com/'],
    ['another port on this machine', 'will-navigate', 'http://localhost:5173/'],
    ['a redirect off the origin', 'will-redirect', 'https://login.example.com/'],
  ])('stops %s and reports it', (_what, kind, url) => {
    const { stopped, report } = harness();
    expect(stopped(kind, url)).toBe(true);
    expect(report).toHaveBeenCalledExactlyOnceWith(url);
  });

  it('says when there is nothing to show, only if no page of the app has loaded', () => {
    const { stopped, nothingToShow, loaded } = harness();
    const signIn = 'https://login.example.com/';
    stopped('will-redirect', signIn);
    expect(nothingToShow).toHaveBeenCalledExactlyOnceWith(signIn);
    loaded();
    stopped('will-redirect', signIn);
    expect(nothingToShow).toHaveBeenCalledOnce();
  });

  it('leaves frames and links for other programs to the guest policy', () => {
    const { stopped, report } = harness();
    expect(stopped('will-redirect', 'https://example.com/', false)).toBe(false);
    expect(stopped('will-navigate', 'mailto:ada@example.com')).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });

  it('loads its own new-tab links in place and reports the rest', () => {
    const { openLink, loadURL, report } = harness();
    openLink(`${ORIGIN}/phone/1`);
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/phone/1`);
    openLink('https://example.com/');
    expect(loadURL).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });
});
