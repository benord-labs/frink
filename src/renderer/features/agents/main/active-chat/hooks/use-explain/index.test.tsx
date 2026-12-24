// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXPLAIN_TEXT,
  type ExplainRequest,
  type ExplainResult,
} from '../../../../../../../shared/types/explain';
import { closeExplanation } from '../../../../../../lib/agent-chat/explain/state';
import {
  agentsSettingsDialogActiveTabAtom,
  agentsSettingsDialogOpenAtom,
} from '../../../../../../lib/atoms';
import { appStore } from '../../../../../../lib/jotai-store';
import { renderWithTrpc } from '../../../../../../lib/test-utils/render-with-trpc';
import { splitViewAtom } from '../../../../atoms';
import { TextSelectionProvider } from '../../../../context/text-selection-context';
import {
  messageAtomFamily,
  perSubChatMainMessageIdsAtomFamily,
} from '../../../../stores/message-store';
import { ExplainButton } from '../../../../ui/ExplainPanel/ExplainButton';
import { ChatHeaderSection } from '../../components/ChatHeaderSection';
import { KeyboardShortcutsManager } from '../../components/KeyboardShortcutsManager';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../../../lib/test-utils/fake-main');
  return installFakeMain();
});

const WORDS = 'I removed the stale lock file.';
type Asked = { request: ExplainRequest; answer: (result: ExplainResult) => void };
let asked: Asked[];
let cancelled: string[];
let prepared: number;
let provider: string;
const addTextContext = vi.fn();
const focusComposer = vi.fn();
const stop = vi.fn(async () => {});
const stopScroll = vi.fn();

function Chat({ pane }: { pane?: number }) {
  return (
    <TextSelectionProvider>
      <div data-pane-index={pane}>
        <div data-pane-chat data-chat-container data-testid="pane">
          <div data-assistant-message-id="reply-1">
            <p>{WORDS}</p>
            <ExplainButton chatId="chat-1" subChatId="sub-1" />
          </div>
        </div>
      </div>
      <textarea aria-label="Composer" />
      <ChatHeaderSection
        messages={[]}
        quickCommentState={null}
        addTextContext={addTextContext}
        handleQuickComment={vi.fn()}
        handleQuickCommentSubmit={vi.fn()}
        handleQuickCommentCancel={vi.fn()}
        handleFocusInput={focusComposer}
        isMobile
        subChatName="Shop"
        chatId="chat-1"
        subChatId="sub-1"
        handleRenameSubChat={vi.fn(async () => {})}
        splitPaneIndex={pane}
        stopScroll={stopScroll}
      />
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
    </TextSelectionProvider>
  );
}

const renderChat = (pane?: number) =>
  renderWithTrpc(
    <Provider store={appStore}>
      <Chat pane={pane} />
    </Provider>,
    main.answer,
  );
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const panel = () => screen.queryByRole('region', { name: 'Explanation' });
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
const key = () =>
  fireEvent.keyDown(document.body, { key: 'i', code: 'KeyI', ctrlKey: true, metaKey: false });
const text = (id: string, words: string) => act(() => main.send(EXPLAIN_TEXT, { id, text: words }));
const answer = (index: number, result: ExplainResult) =>
  act(async () => asked[index]?.answer(result));

async function lastAsked(count: number): Promise<ExplainRequest> {
  await waitFor(() => expect(asked).toHaveLength(count));
  return asked[count - 1].request;
}

async function explainWords(label = 'Explain'): Promise<ExplainRequest> {
  const before = asked.length;
  window.getSelection()?.selectAllChildren(screen.getByText(WORDS));
  fireEvent.click(await screen.findByRole('button', { name: label }));
  await waitFor(() => expect(screen.queryByText('Add to context')).toBeNull());
  return lastAsked(before + 1);
}

/** A message box holding `draft`, with the person's caret `offset` characters into it. */
function draftBox(draft: string, offset: number) {
  const box = document.createElement('div');
  const words = document.createTextNode(draft);
  box.contentEditable = 'true';
  box.tabIndex = 0;
  box.append(words);
  screen.getByTestId('pane').append(box);
  box.focus();
  window.getSelection()?.collapse(words, offset);
  return { box, words };
}

/** As a browser does: a text field takes the page's selection along with the focus. */
function clickFollowUp(): void {
  const field = screen.getByRole('textbox', { name: 'Ask a follow-up' });
  field.focus();
  window.getSelection()?.collapse(field.parentElement, 0);
}

function caret(): [Node | null | undefined, number | undefined] {
  const selection = window.getSelection();
  return [selection?.anchorNode, selection?.anchorOffset];
}

async function followUp(question: string): Promise<void> {
  const box = screen.getByRole('textbox', { name: 'Ask a follow-up' });
  fireEvent.change(box, { target: { value: question } });
  const form = box.closest('form');
  if (form) fireEvent.submit(form);
}

beforeEach(() => {
  asked = [];
  cancelled = [];
  prepared = 0;
  provider = 'claude-code';
  vi.clearAllMocks();
  window.getSelection()?.removeAllRanges();
  main.answer = async ({ path, input }) => {
    if (path === 'chats.get') return { id: 'chat-1', provider };
    // SAFETY: the calls left are the explanation's own.
    const request = input as ExplainRequest;
    if (path === 'explain.prepare') prepared += 1;
    if (path === 'explain.cancel') cancelled.push(request.id);
    if (path === 'explain.ask')
      return new Promise<ExplainResult>((resolve) => asked.push({ request, answer: resolve }));
  };
  vi.stubGlobal('Highlight', class {});
  vi.stubGlobal('CSS', { highlights: new Map(), escape: String });
  // happy-dom lays nothing out, and the panel hides while its words measure as off screen.
  for (const measured of [Element.prototype, Range.prototype])
    vi.spyOn(measured, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const say = (id: string, role: 'user' | 'assistant', words: string) =>
    appStore.set(messageAtomFamily(id), { id, role, parts: [{ type: 'text', text: words }] });
  say('ask-1', 'user', 'why is it stuck?');
  say('reply-1', 'assistant', WORDS);
  appStore.set(perSubChatMainMessageIdsAtomFamily('sub-1'), ['ask-1', 'reply-1']);
});
afterEach(() => {
  closeExplanation();
  cleanup();
  appStore.set(splitViewAtom, (now) => ({ ...now, chatIds: [], activePaneIndex: 0 }));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('explaining a reply', () => {
  it('answers beside the words as they are written, and says the whole answer once', async () => {
    renderChat();
    const request = await explainWords();
    expect(request).toMatchObject({
      chatId: 'chat-1',
      selected: WORDS,
      reply: WORDS,
      answering: 'why is it stuck?',
      followUp: null,
    });
    expect(panel()).toHaveFocus();
    expect(stopScroll).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(/^Explaining$/);

    text(request.id, 'It was');
    expect(panel()).toHaveTextContent('It was');
    expect(screen.getByRole('status')).toHaveTextContent(/^Explaining$/);

    await answer(0, { status: 'answered', text: 'It was blocked.', login: 'Work' });
    expect(screen.getByRole('status')).toHaveTextContent(/^It was blocked.$/);
    expect(panel()).toHaveTextContent('Claude, Work login');
    expect(addTextContext).not.toHaveBeenCalled();
  });

  it('closes on Escape without stopping the agent, and gives the keyboard back', async () => {
    renderChat();
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    composer.focus();
    const { id } = await explainWords();

    escape();
    expect(panel()).toBeNull();
    expect(stop).not.toHaveBeenCalled();
    await waitFor(() => expect(cancelled).toEqual([id]));
    await waitFor(() => expect(composer).toHaveFocus());

    escape();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('gives the caret back where the person last typed after a follow-up', async () => {
    renderChat();
    const { box, words } = draftBox('please fix it', 6);
    key();
    await lastAsked(1);
    clickFollowUp();
    escape();
    await waitFor(() => expect(box).toHaveFocus());
    expect(caret()).toEqual([words, 6]);

    key();
    await lastAsked(2);
    // Goes on typing while the panel is open.
    box.focus();
    window.getSelection()?.collapse(words, 10);
    clickFollowUp();
    escape();
    await waitFor(() => expect(box).toHaveFocus());
    expect(caret()).toEqual([words, 10]);
  });

  it('gives the caret back after words that were written while another part had the focus', async () => {
    renderChat();
    const { box, words } = draftBox('please fix it', 6);
    key();
    await lastAsked(1);
    expect(panel()).toHaveFocus();
    words.insertData(6, ' quickly');
    window.getSelection()?.collapse(words, 14);
    fireEvent.input(box);
    clickFollowUp();
    escape();
    await waitFor(() => expect(box).toHaveFocus());
    expect(caret()).toEqual([words, 14]);
  });

  it('gives the caret back after words that were written during a follow-up', async () => {
    renderChat();
    const { box, words } = draftBox('please fix it', 6);
    key();
    await lastAsked(1);
    clickFollowUp();
    words.appendData(' today');
    fireEvent.input(box);
    escape();
    await waitFor(() => expect(box).toHaveFocus());
    expect(caret()).toEqual([words, 6]);
  });

  it('puts the caret at the end when the words it was in are gone', async () => {
    renderChat();
    const { box } = draftBox('please fix it', 6);
    key();
    await lastAsked(1);
    clickFollowUp();
    box.replaceChildren('another draft');
    escape();
    await waitFor(() => expect(box).toHaveFocus());
    expect(caret()).toEqual([box, 1]);
  });

  it('gives the caret back when the answer is used in the chat', async () => {
    renderChat();
    const { box, words } = draftBox('please fix it', 6);
    key();
    await lastAsked(1);
    await answer(0, { status: 'answered', text: 'It was blocked.', login: null });
    clickFollowUp();
    focusComposer.mockImplementationOnce(() => box.focus());
    press('Use in chat');
    expect(box).toHaveFocus();
    expect(caret()).toEqual([words, 6]);
  });

  it('ignores a click elsewhere, and closes when its chat is left', async () => {
    const { unmount } = renderChat();
    const { id } = await explainWords();
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(panel()).not.toBeNull();

    unmount();
    await waitFor(() => expect(cancelled).toEqual([id]));
  });

  it('never shows late words of an old question in a new one', async () => {
    renderChat();
    const old = await explainWords();
    press('Explain in plain words');
    const { id, selected } = await lastAsked(2);
    expect(selected).toBeNull();
    expect(cancelled).toEqual([old.id]);

    text(old.id, 'Old words');
    await answer(0, { status: 'answered', text: 'Old answer', login: 'Work' });
    expect(panel()).not.toHaveTextContent('Old');
    text(id, 'New words');
    expect(panel()).toHaveTextContent('New words');
  });

  it('asks a follow-up with what it has explained, once the answer is finished', async () => {
    renderChat();
    await explainWords();
    await followUp('too soon');
    await answer(0, { status: 'answered', text: 'It was blocked.', login: 'Work' });
    await followUp('is it safe?');

    expect(await lastAsked(2)).toMatchObject({
      followUp: 'is it safe?',
      explained: [{ asked: null, answer: 'It was blocked.' }],
    });
    expect(panel()).toHaveTextContent('It was blocked.');
  });

  it('brings a follow-up into view, then stays where the person scrolls to', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.textContent?.startsWith('is it safe?') ? 90 : 0;
    });
    renderChat();
    await explainWords();
    await answer(0, { status: 'answered', text: 'It was blocked.', login: 'Work' });
    await followUp('is it safe?');
    const { id } = await lastAsked(2);
    const body = screen.getByText('is it safe?').parentElement?.parentElement;
    if (!body) throw new Error('no conversation');
    expect(body.scrollTop).toBe(90);

    fireEvent.wheel(body);
    body.scrollTop = 0;
    text(id, 'Yes');
    expect(body).toHaveTextContent('Yes');
    expect(body.scrollTop).toBe(0);
  });

  it('keeps the words of an answer that failed, and tries again', async () => {
    renderChat();
    const { id } = await explainWords();
    text(id, 'It was');
    await answer(0, { status: 'failed', login: 'Work' });
    expect(screen.getByRole('alert')).toHaveTextContent('Claude could not finish.');
    expect(panel()).toHaveTextContent('It was');

    screen.getByRole('button', { name: 'Try again' }).focus();
    press('Try again');
    expect(await lastAsked(2)).toMatchObject({ explained: [], followUp: null });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(panel()).toHaveFocus();
  });

  it('keeps a question being typed when an answer fails, and asks it instead', async () => {
    renderChat();
    await explainWords();
    const box = screen.getByRole('textbox', { name: 'Ask a follow-up' });
    box.focus();
    fireEvent.change(box, { target: { value: 'is it safe?' } });
    await answer(0, { status: 'failed', login: 'Work' });
    expect(box).toHaveFocus();
    expect(box).toHaveValue('is it safe?');

    await followUp('is it safe?');
    expect(await lastAsked(2)).toMatchObject({ explained: [], followUp: 'is it safe?' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes the whole reply, and a question that failed, to the chat', async () => {
    renderChat();
    press('Explain in plain words');
    await lastAsked(1);
    await answer(0, { status: 'no-login' });
    press('Ask in chat');
    expect(addTextContext).toHaveBeenLastCalledWith(WORDS, expect.anything());

    press('Explain in plain words');
    await lastAsked(2);
    await answer(1, { status: 'answered', text: 'It was blocked.', login: null });
    await followUp('is it safe?');
    await lastAsked(3);
    await answer(2, { status: 'failed', login: null });
    press('Ask in chat');
    expect(addTextContext).toHaveBeenLastCalledWith(
      `My question: is it safe?\n\nAbout: ${WORDS}`,
      expect.anything(),
    );
  });

  it('explains the plan a reply carries, along with what it says', async () => {
    appStore.set(messageAtomFamily('reply-1'), {
      id: 'reply-1',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Here is the plan.' },
        { type: 'tool-frink-plan', toolCallId: 'p', input: { planText: '# Move the lock' } },
      ],
    });
    renderChat();
    press('Explain in plain words');
    expect((await lastAsked(1)).reply).toBe('Here is the plan.\n\n# Move the lock');
  });

  it('starts Claude early for someone reaching for Explain, not for focus given back', async () => {
    renderChat();
    const button = screen.getByRole('button', { name: 'Explain in plain words' });
    screen.getByRole('textbox', { name: 'Composer' }).focus();
    button.focus();
    await waitFor(() => expect(prepared).toBe(1));

    fireEvent.click(button);
    await lastAsked(1);
    escape();
    await waitFor(() => expect(button).toHaveFocus());
    expect(prepared).toBe(1);
  });

  it('says how to get a Claude login when there is none, or takes the words to the chat', async () => {
    renderChat();
    await explainWords();
    await answer(0, { status: 'no-login' });
    expect(screen.getByRole('alert')).toHaveTextContent('Explaining needs a Claude login.');

    press('Ask in chat');
    expect(addTextContext).toHaveBeenCalledWith(WORDS, {
      type: 'assistant-message',
      messageId: 'reply-1',
    });
    expect(panel()).toBeNull();

    await explainWords();
    await answer(1, { status: 'no-login' });
    press('Open Settings');
    expect(appStore.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
    await waitFor(() => expect(panel()).toBeNull());
    appStore.set(agentsSettingsDialogOpenAtom, false);
  });

  it('puts the explanation in the composer only when asked, saying where it came from', async () => {
    renderChat();
    await explainWords();
    await answer(0, { status: 'answered', text: 'It was blocked.', login: null });
    press('Use in chat');

    expect(addTextContext).toHaveBeenCalledExactlyOnceWith(
      `Explanation of '${WORDS}' from a side question: It was blocked.`,
      { type: 'assistant-message', messageId: 'reply-1' },
    );
    expect(focusComposer).toHaveBeenCalledOnce();

    press('Explain in plain words');
    await lastAsked(2);
    await answer(1, { status: 'answered', text: 'It was blocked.', login: null });
    await followUp('is it safe?');
    await lastAsked(3);
    await answer(2, { status: 'answered', text: 'No.', login: null });
    press('Use in chat');
    expect(addTextContext).toHaveBeenLastCalledWith(
      'Side question about the reply: is it safe?\n\nAnswer: No.',
      expect.anything(),
    );
  });

  it('says that another company’s chat is explained by Claude before it is pressed', async () => {
    provider = 'codex';
    renderChat();
    expect(await screen.findByRole('button', { name: 'Explain with Claude' })).toBeVisible();
    window.getSelection()?.selectAllChildren(screen.getByText(WORDS));
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Explain with Claude' })).toHaveLength(2),
    );
  });

  it('explains the newest reply from the keyboard, or its selected words, in the focused pane', async () => {
    appStore.set(splitViewAtom, (now) => ({
      ...now,
      chatIds: ['x', 'chat-1'],
      activePaneIndex: 0,
    }));
    renderChat(1);
    const [words] = screen.getByText(WORDS).childNodes;
    key();
    act(() => appStore.set(splitViewAtom, (now) => ({ ...now, activePaneIndex: 1 })));
    // A drag over nothing but a space leaves a selection with no words in it.
    window.getSelection()?.setBaseAndExtent(words, 1, words, 2);
    key();
    expect((await lastAsked(1)).selected).toBeNull();

    window.getSelection()?.selectAllChildren(screen.getByText(WORDS));
    key();
    expect((await lastAsked(2)).selected).toBe(WORDS);
  });

  it('leaves the chat alone when the key has no reply to explain, or a side panel hides it', () => {
    appStore.set(perSubChatMainMessageIdsAtomFamily('sub-1'), ['ask-1']);
    renderChat(0);
    key();
    appStore.set(perSubChatMainMessageIdsAtomFamily('sub-1'), ['ask-1', 'reply-1']);
    screen.getByTestId('pane').style.visibility = 'hidden';
    key();
    expect(stopScroll).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
  });
});
