// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { appStore } from '../jotai-store';
import { browserComposerInboxAtomFamily, sendToComposer } from './composer-inbox';
import { useBrowserComposerInbox } from './use-browser-composer-inbox';

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={appStore}>{children}</Provider>
);

describe('browser composer inbox', () => {
  it('hands queued items to the composer once and empties the inbox', () => {
    const addAttachments = vi.fn<(files: File[]) => void>();
    const addContext = vi.fn<(text: string, source: string) => void>();
    renderHook(
      () => useBrowserComposerInbox('chat-1', { addAttachments, addContext, enabled: true }),
      { wrapper },
    );
    const file = new File(['x'], 'page-part-a1.jpg', { type: 'image/jpeg' });
    act(() =>
      sendToComposer('chat-1', [
        { kind: 'context', text: 'Box', source: 'page-part:a1' },
        { kind: 'image', file },
      ]),
    );
    expect(addAttachments).toHaveBeenCalledWith([file]);
    expect(addContext).toHaveBeenCalledWith('Box', 'page-part:a1');
    expect(appStore.get(browserComposerInboxAtomFamily('chat-1'))).toEqual([]);
  });

  it('keeps items sent to one chat away from another chat composer', () => {
    const addContext = vi.fn<(text: string, source: string) => void>();
    renderHook(
      () =>
        useBrowserComposerInbox('chat-a', { addAttachments: vi.fn(), addContext, enabled: true }),
      { wrapper },
    );
    act(() =>
      sendToComposer('chat-b', [{ kind: 'context', text: 'x', source: 'browser:http://a.test/' }]),
    );
    expect(addContext).not.toHaveBeenCalled();
    expect(appStore.get(browserComposerInboxAtomFamily('chat-b'))).toHaveLength(1);
  });

  it('leaves items for the focused composer when the same chat shows in another pane', () => {
    const background = vi.fn<(text: string, source: string) => void>();
    const focused = vi.fn<(text: string, source: string) => void>();
    const targets = (addContext: typeof focused, enabled: boolean) => ({
      addAttachments: vi.fn(),
      addContext,
      enabled,
    });
    renderHook(() => useBrowserComposerInbox('chat-split', targets(background, false)), {
      wrapper,
    });
    renderHook(() => useBrowserComposerInbox('chat-split', targets(focused, true)), { wrapper });
    act(() =>
      sendToComposer('chat-split', [
        { kind: 'context', text: 'x', source: 'browser:http://a.test/' },
      ]),
    );
    expect(background).not.toHaveBeenCalled();
    expect(focused).toHaveBeenCalledTimes(1);
  });
});
