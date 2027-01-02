// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPageState, DevServerTarget } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { BrowserActions, PickResult } from '@/lib/browser/browser-actions';
import { requestAddressFocus } from '@/lib/browser/browser-shortcuts';
import type { ElementPicker } from '@/lib/browser/use-element-picker';
import { BrowserAgentStrip } from '../BrowserAgentStrip';
import { BrowserEmptyState } from '../BrowserEmptyState';
import { BrowserMenu } from '../BrowserMenu';
import { BrowserPageTabs } from '../BrowserPageTabs';
import { BrowserToolbar } from '../BrowserToolbar';

function fakeActions() {
  return {
    navigate: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    stop: vi.fn(),
    openPage: vi.fn(),
    closePage: vi.fn(),
    selectPage: vi.fn(),
    reopenPage: vi.fn(),
    tabKey: vi.fn(async () => undefined),
    focusPage: vi.fn(),
    control: vi.fn(),
    emulate: vi.fn(),
    sendErrors: vi.fn(),
    capture: vi.fn(),
    pick: vi.fn(async (): Promise<PickResult> => 'started'),
    clearSiteData: vi.fn(),
    openDevTools: vi.fn(),
    openExternal: vi.fn(),
    copyUrl: vi.fn(),
    zoom: vi.fn(),
    answerExternalLink: vi.fn(),
    showDownload: vi.fn(),
  } satisfies BrowserActions;
}

function page(overrides: Partial<BrowserPageState> = {}): BrowserPageState {
  return {
    pageId: 'p1',
    url: 'http://localhost:5173/',
    title: 'Signup',
    loading: false,
    canGoBack: false,
    canGoForward: true,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: null,
    controller: { kind: 'none' },
    caption: null,
    ...overrides,
  };
}

function wrap(children: ReactNode) {
  return render(<TooltipProvider>{children}</TooltipProvider>);
}

function fakePicker(count: number | null = null): ElementPicker {
  const pick = count === null ? null : { pageId: 'p1', count, max: 10 };
  return {
    pick,
    busy: false,
    start: vi.fn(),
    edit: vi.fn(),
    done: vi.fn(),
    editLost: null,
    clearEditLost: vi.fn(),
  };
}

function renderToolbar(current: BrowserPageState, actions = fakeActions(), picker = fakePicker()) {
  wrap(
    <BrowserToolbar
      page={current}
      pageCount={1}
      emulation={{}}
      devServers={[]}
      recentUrls={[]}
      actions={actions}
      picker={picker}
      onStopEditing={vi.fn()}
      onFind={vi.fn()}
    />,
  );
  return actions;
}

afterEach(cleanup);

describe('BrowserToolbar', () => {
  it('announces full screen and toggles it from the toolbar', () => {
    const toggle = vi.fn();
    const toolbar = (fullScreen: boolean) => (
      <TooltipProvider>
        <BrowserToolbar
          page={page()}
          pageCount={1}
          emulation={{}}
          devServers={[]}
          recentUrls={[]}
          actions={fakeActions()}
          picker={fakePicker()}
          onStopEditing={vi.fn()}
          fullScreen={fullScreen}
          onToggleFullScreen={toggle}
          onFind={vi.fn()}
        />
      </TooltipProvider>
    );
    const { rerender } = render(toolbar(false));
    const button = screen.getByRole('button', { name: 'Full screen' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(1);
    rerender(toolbar(true));
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBe(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it('offers Stop while loading and Reload once loaded', () => {
    const actions = renderToolbar(page({ loading: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop loading' }));
    expect(actions.stop).toHaveBeenCalledWith('p1');
    expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument();
    cleanup();

    const loaded = renderToolbar(page());
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(loaded.reload).toHaveBeenCalledWith('p1');
  });

  it('keeps Back inert when there is no history', () => {
    const actions = renderToolbar(page());
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(back);
    expect(actions.back).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(actions.forward).toHaveBeenCalledWith('p1');
  });

  it('shows the error badge only with errors, and sends them on click', () => {
    renderToolbar(page());
    expect(screen.queryByRole('button', { name: /page error/ })).not.toBeInTheDocument();
    cleanup();

    const actions = renderToolbar(page({ errorCount: 3 }));
    fireEvent.click(screen.getByRole('button', { name: /3 page errors/ }));
    expect(actions.sendErrors).toHaveBeenCalledWith('p1', 'http://localhost:5173/');
  });

  it('starts picking, then shows the pick button pressed and finishes on the next click', () => {
    const idle = fakePicker();
    renderToolbar(page(), fakeActions(), idle);
    fireEvent.click(screen.getByRole('button', { name: 'Pick elements' }));
    expect(idle.start).toHaveBeenCalledTimes(1);
    cleanup();

    const picking = fakePicker(2);
    renderToolbar(page(), fakeActions(), picking);
    const done = screen.getByRole('button', { name: 'Add to message' });
    expect(done).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(done);
    expect(picking.done).toHaveBeenCalledTimes(1);
  });

  it('captures the whole page on Shift-click', () => {
    const actions = renderToolbar(page());
    fireEvent.click(screen.getByRole('button', { name: 'Screenshot' }), { shiftKey: true });
    expect(actions.capture).toHaveBeenCalledWith('p1', true);
  });
});

describe('BrowserMenu', () => {
  const openMenu = (canReopen: boolean) => {
    const actions = fakeActions();
    const menu = { page: page(), pageCount: 1, emulation: {}, actions, onFind: vi.fn() };
    wrap(<BrowserMenu {...menu} canReopen={canReopen} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More browser options' }), {
      key: 'Enter',
    });
    return actions;
  };

  it('leaves the cursor in the address of a new page that shows at once', async () => {
    const actions = fakeActions();
    actions.openPage.mockImplementation(() => screen.getByRole('combobox').focus());
    renderToolbar(page(), actions);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More browser options' }), {
      key: 'Enter',
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'New page' }));
    // Long enough for a closing menu to give the keyboard to its button.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(actions.openPage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  it('brings back a closed page, and offers it only once one was closed', () => {
    const actions = openMenu(true);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen closed page' }));
    expect(actions.reopenPage).toHaveBeenCalledTimes(1);
    cleanup();

    openMenu(false);
    const item = screen.getByRole('menuitem', { name: 'Reopen closed page' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('BrowserPageTabs', () => {
  it('stays hidden with a single page', () => {
    wrap(<BrowserPageTabs pages={[page()]} activePageId="p1" actions={fakeActions()} />);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('marks the page an agent drives and switches pages on click', () => {
    const actions = fakeActions();
    const driven = page({ pageId: 'p2', title: 'Docs', controller: { kind: 'agent' } });
    wrap(<BrowserPageTabs pages={[page(), driven]} activePageId="p1" actions={actions} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Docs, agent is using this page' }));
    expect(actions.selectPage).toHaveBeenCalledWith('p2');
  });

  it('opens a seventh page too', () => {
    const actions = fakeActions();
    const pages = Array.from({ length: 6 }, (_, i) => page({ pageId: `p${i}`, title: `T${i}` }));
    wrap(<BrowserPageTabs pages={pages} activePageId="p0" actions={actions} />);
    fireEvent.click(screen.getByRole('button', { name: 'New page' }));
    expect(actions.openPage).toHaveBeenCalledOnce();
  });
});

describe('BrowserAgentStrip', () => {
  it('is absent when nobody drives the page', () => {
    wrap(<BrowserAgentStrip page={page()} actions={fakeActions()} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('lets you take over or stop an agent, then hand back', () => {
    const actions = fakeActions();
    const driving = page({ controller: { kind: 'agent' }, caption: 'Clicking "Save"' });
    wrap(<BrowserAgentStrip page={driving} actions={actions} />);
    expect(screen.getByText('Clicking "Save"')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take over' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(actions.control.mock.calls).toEqual([
      ['p1', 'take'],
      ['p1', 'stop'],
    ]);
    cleanup();

    wrap(<BrowserAgentStrip page={page({ controller: { kind: 'human' } })} actions={actions} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hand back' }));
    expect(actions.control).toHaveBeenLastCalledWith('p1', 'handBack');
  });

  it('announces only who has the page, never each step or the buttons', () => {
    const driving = page({ controller: { kind: 'agent' }, caption: 'Typing into "Email"' });
    wrap(<BrowserAgentStrip page={driving} actions={fakeActions()} />);
    expect(screen.getByRole('status')).toHaveTextContent(/^Agent is using this page$/);
  });
});

describe('BrowserEmptyState', () => {
  const vite: DevServerTarget = { port: 5173, label: 'vite', url: 'http://localhost:5173' };

  it('lists running dev servers and opens one on click', () => {
    const onOpen = vi.fn();
    wrap(<BrowserEmptyState chatId="c1" devServers={[vite]} recentUrls={[]} onOpen={onOpen} />);
    expect(screen.getByText('vite · port 5173')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /localhost:5173/ }));
    expect(onOpen).toHaveBeenCalledWith('http://localhost:5173');
  });

  it('takes the keyboard only when the Browser shortcut opened the tab', () => {
    const addressRef = createRef<HTMLInputElement>();
    const empty = () => (
      <BrowserEmptyState
        chatId="c1"
        devServers={[]}
        recentUrls={[]}
        onOpen={vi.fn()}
        addressRef={addressRef}
      />
    );
    wrap(empty());
    expect(addressRef.current).not.toHaveFocus();
    cleanup();
    requestAddressFocus('c1');
    wrap(empty());
    expect(addressRef.current).toHaveFocus();
  });

  it('explains what to do when no dev server runs', () => {
    wrap(<BrowserEmptyState chatId="c1" devServers={[]} recentUrls={[]} onOpen={vi.fn()} />);
    expect(
      screen.getByText('Type an address, or ask in the chat to open a page.'),
    ).toBeInTheDocument();
  });

  it('opens what was typed, resolved like a browser address bar', () => {
    const onOpen = vi.fn();
    wrap(<BrowserEmptyState chatId="c1" devServers={[vite]} recentUrls={[]} onOpen={onOpen} />);
    const field = screen.getByRole('combobox', { name: 'Address' });
    fireEvent.focus(field);
    expect(screen.getByRole('option', { name: /localhost:5173/ })).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'localhost:3000' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith('http://localhost:3000/');
  });

  it('points a screen reader at the suggestion the arrow keys highlight', () => {
    wrap(<BrowserEmptyState chatId="c1" devServers={[vite]} recentUrls={[]} onOpen={vi.fn()} />);
    const field = screen.getByRole('combobox', { name: 'Address' });
    fireEvent.focus(field);
    expect(field).not.toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const option = screen.getByRole('option', { name: /localhost:5173/ });
    expect(field).toHaveAttribute('aria-activedescendant', option.id);
    expect(option.id).not.toBe('');
  });
});
