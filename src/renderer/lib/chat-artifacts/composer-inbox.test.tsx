// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PickedElement } from '../../../shared/types/browser';
import { appStore } from '../jotai-store';
import {
  browserComposerInboxAtomFamily,
  pickedElementItems,
  sendToComposer,
} from './composer-inbox';
import { useBrowserComposerInbox } from './use-browser-composer-inbox';

const element: PickedElement = {
  url: 'http://localhost:3000/settings',
  selector: 'form > button.save',
  tag: 'button',
  text: 'Save',
  outerHtml: '<button class="save">Save</button>',
  rect: { x: 0, y: 0, width: 80, height: 32 },
  components: ['SaveButton', 'SettingsForm'],
  source: { file: 'src/SaveButton.tsx', line: 12, approximate: false },
  styles: { color: 'red' },
  cropDataUrl: 'data:image/jpeg;base64,AAEC',
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={appStore}>{children}</Provider>
);

describe('browser composer inbox', () => {
  it('turns a picked element into a context block and its cropped picture', () => {
    const [context, image] = pickedElementItems(element);
    expect(context).toEqual({
      kind: 'context',
      url: element.url,
      text: [
        '<SaveButton> button "Save" · src/SaveButton.tsx:12',
        'Page: http://localhost:3000/settings',
        'Selector: form > button.save',
        'Components: SaveButton < SettingsForm',
        'Styles: color: red',
        'HTML: <button class="save">Save</button>',
      ].join('\n'),
    });
    expect(image?.kind === 'image' && [image.file.type, image.file.size]).toEqual([
      'image/jpeg',
      3,
    ]);
  });

  it('marks a stack-frame line as approximate and names a bare element by its tag', () => {
    const approximate = {
      ...element,
      source: { file: 'src/App.tsx', line: 31, approximate: true },
    };
    const bare = { ...element, text: '', components: [], source: null };
    const headline = (picked: PickedElement) => pickedElementItems(picked)[0];
    expect(headline(approximate)).toMatchObject({
      text: expect.stringMatching(/^<SaveButton> button "Save" · src\/App\.tsx:≈31\n/),
    });
    expect(headline(bare)).toMatchObject({ text: expect.stringMatching(/^<button>\nPage: /) });
  });

  it('hands queued items to the composer once and empties the inbox', () => {
    const addAttachments = vi.fn<(files: File[]) => void>();
    const addContext = vi.fn<(text: string, url: string) => void>();
    renderHook(
      () => useBrowserComposerInbox('chat-1', { addAttachments, addContext, enabled: true }),
      { wrapper },
    );
    act(() => sendToComposer('chat-1', pickedElementItems(element)));
    expect(addAttachments).toHaveBeenCalledTimes(1);
    expect(addAttachments.mock.calls[0]?.[0]).toHaveLength(1);
    expect(addContext).toHaveBeenCalledTimes(1);
    expect(addContext.mock.calls[0]?.[1]).toBe(element.url);
    expect(appStore.get(browserComposerInboxAtomFamily('chat-1'))).toEqual([]);
  });

  it('keeps items sent to one chat away from another chat composer', () => {
    const addContext = vi.fn<(text: string, url: string) => void>();
    renderHook(
      () =>
        useBrowserComposerInbox('chat-a', { addAttachments: vi.fn(), addContext, enabled: true }),
      { wrapper },
    );
    act(() => sendToComposer('chat-b', [{ kind: 'context', text: 'x', url: 'http://a.test/' }]));
    expect(addContext).not.toHaveBeenCalled();
    expect(appStore.get(browserComposerInboxAtomFamily('chat-b'))).toHaveLength(1);
  });

  it('leaves items for the focused composer when the same chat shows in another pane', () => {
    const background = vi.fn<(text: string, url: string) => void>();
    const focused = vi.fn<(text: string, url: string) => void>();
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
      sendToComposer('chat-split', [{ kind: 'context', text: 'x', url: 'http://a.test/' }]),
    );
    expect(background).not.toHaveBeenCalled();
    expect(focused).toHaveBeenCalledTimes(1);
  });
});
