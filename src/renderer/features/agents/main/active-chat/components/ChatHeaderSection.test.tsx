// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '../../../../../lib/test-utils/render-with-trpc';
import { splitViewAtom } from '../../../atoms';
import { TextSelectionProvider } from '../../../context/text-selection-context';
import { ChatHeaderSection } from './ChatHeaderSection';
import { KeyboardShortcutsManager } from './KeyboardShortcutsManager';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => null;
const render = (ui: ReactElement) => renderWithTrpc(ui, main.answer);

const props = {
  chatId: 'chat-1',
  stopScroll: vi.fn(),
  messages: [],
  quickCommentState: null,
  addTextContext: vi.fn(),
  handleQuickComment: vi.fn(),
  handleQuickCommentSubmit: vi.fn(),
  handleQuickCommentCancel: vi.fn(),
  handleFocusInput: vi.fn(),
  subChatName: 'My Chat',
  subChatId: 'sc-1',
  handleRenameSubChat: vi.fn(),
};

afterEach(cleanup);

describe('ChatHeaderSection title row', () => {
  it('hides the title row in a Compact split pane, where the PaneHeader already shows the title', () => {
    render(
      <TextSelectionProvider>
        <ChatHeaderSection {...props} isMobile={false} />
      </TextSelectionProvider>,
    );

    expect(screen.getByText('My Chat').closest('.shrink-0')?.className).toContain(
      '@max-[30rem]/pane:hidden',
    );
  });

  it('omits the title row on mobile', () => {
    render(
      <TextSelectionProvider>
        <ChatHeaderSection {...props} isMobile />
      </TextSelectionProvider>,
    );

    expect(screen.queryByText('My Chat')).toBeNull();
  });
});

describe('selection menu', () => {
  const reply = <p data-assistant-message-id="reply-1">Rebase onto main first.</p>;
  const selectReply = () =>
    window.getSelection()?.selectAllChildren(screen.getByText('Rebase onto main first.'));

  it('shows once in split view, for the focused pane', async () => {
    const store = createStore();
    store.set(splitViewAtom, (now) => ({ ...now, chatIds: ['a', 'b'], activePaneIndex: 1 }));
    const addToFirst = vi.fn();
    const addToSecond = vi.fn();
    render(
      <Provider store={store}>
        {reply}
        {[addToFirst, addToSecond].map((addTextContext, pane) => (
          <TextSelectionProvider key={pane}>
            <ChatHeaderSection
              {...props}
              addTextContext={addTextContext}
              splitPaneIndex={pane}
              isMobile
            />
          </TextSelectionProvider>
        ))}
      </Provider>,
    );

    selectReply();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to context' }));

    expect(addToFirst).not.toHaveBeenCalled();
    expect(addToSecond).toHaveBeenCalledOnce();
  });

  it('closes on Escape without stopping the agent; the next Escape stops it', async () => {
    const stop = vi.fn(async () => {});
    render(
      <TextSelectionProvider>
        {reply}
        <ChatHeaderSection {...props} isMobile />
        <KeyboardShortcutsManager
          isActive
          isStreaming
          pendingQuestions={null}
          hasUnapprovedPlan={false}
          editorRef={{ current: null }}
          stop={stop}
          handleQuestionsSkip={vi.fn()}
          handleApprovePlan={vi.fn()}
          scrollToBottom={vi.fn()}
        />
      </TextSelectionProvider>,
    );
    selectReply();
    await screen.findByRole('button', { name: 'Add to context' });

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Add to context' })).toBeNull();
    expect(stop).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(stop).toHaveBeenCalledOnce();
  });
});
