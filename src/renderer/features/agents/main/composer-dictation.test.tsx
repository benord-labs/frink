// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTENING_HEARD } from '../../../../shared/types/voice/listening';
import { TooltipProvider } from '../../../components/ui/tooltip';
import { findChatInput } from '../../../lib/focus-chat-input';
import { installFakeMicrophone, installFakeTyping } from '../../../lib/test-utils/fake-microphone';
import { renderWithTrpc } from '../../../lib/test-utils/render-with-trpc';
import type { AgentsMentionsEditorHandle } from '../mentions';
import { ChatInputArea } from './chat-input-area';
import { NewChatForm } from './new-chat-form';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

let listening: string;
let finished: boolean;
let created: string[];

/** Answers the calls these tests need; every other query stays loading. */
const answer: typeof main.answer = ({ path, input }) => {
  switch (path) {
    case 'listening.state':
      return Promise.resolve({ kind: 'ready', size: 1 });
    case 'listening.start':
      // SAFETY: starting always names its session.
      listening = (input as { id: string }).id;
      return Promise.resolve('started');
    case 'listening.finish':
      finished = true;
      return Promise.resolve(undefined);
    case 'projects.scaffold':
      return Promise.resolve({ id: 'project-1', path: '/repo' });
    case 'chats.create':
      created.push(JSON.stringify(input));
      return new Promise(() => {});
    default:
      return new Promise(() => {});
  }
};

const say = (kind: 'live' | 'final', text: string) =>
  act(() =>
    main.send(LISTENING_HEARD, {
      id: listening,
      heard: kind === 'live' ? { kind, text } : { kind, text, more: false },
    }),
  );
const close = () =>
  act(() => main.send(LISTENING_HEARD, { id: listening, heard: { kind: 'closed' } }));

/** Dictates half a sentence into the composer on screen, and returns its text box. */
async function sayHalf(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
  await screen.findByText(/Getting ready/);
  say('live', 'tell the');
  const box = findChatInput();
  if (!box) throw new Error('no text box');
  return box;
}

function renderChat() {
  const editorRef = createRef<AgentsMentionsEditorHandle>();
  const sent: string[] = [];
  const send = (how: string) => () => void sent.push(`${how}: ${editorRef.current?.getValue()}`);
  renderWithTrpc(
    <TooltipProvider>
      <ChatInputArea
        editorRef={editorRef}
        fileInputRef={{ current: null }}
        onSend={send('sent')}
        onForceSend={send('forced')}
        onStop={vi.fn(async () => undefined)}
        onCompact={vi.fn()}
        isStreaming={false}
        isCompacting={false}
        images={[]}
        onAddAttachments={vi.fn()}
        onRemoveImage={vi.fn()}
        isUploading={false}
        textContexts={[]}
        onRemoveTextContext={vi.fn()}
        messageTokenData={{ contextTokens: 0, contextWindow: null, promptCacheExpiresAt: null }}
        subChatId="sub-chat-1"
        parentChatId="chat-1"
        projectPath="/repo"
        changedFiles={[]}
        codeSelectionContext={null}
        onClearCodeSelection={vi.fn()}
        activeFileName={null}
        activeFilePath={null}
        activeFileDismissed={false}
        onDismissActiveFile={vi.fn()}
      />
    </TooltipProvider>,
    answer,
  );
  return sent;
}

beforeEach(() => {
  installFakeMicrophone();
  installFakeTyping();
  finished = false;
  created = [];
  main.answer = answer;
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('a new chat keeps listening while its own buttons are used, and Esc from one still stops it', async () => {
  renderWithTrpc(
    <TooltipProvider>
      <NewChatForm />
    </TooltipProvider>,
    answer,
  );
  await sayHalf();
  const attach = screen.getByRole('button', { name: 'Attach files' });
  act(() => attach.focus());
  expect(screen.getByText(/Getting ready/)).toBeVisible();
  fireEvent.keyDown(attach, { key: 'Escape' });
  expect(screen.getByText('Writing down the last words.')).toBeVisible();
  await waitFor(() => expect(finished).toBe(true));
  close();
  const chord = { key: 's', code: 'KeyS', shiftKey: true, ctrlKey: true };
  fireEvent.keyDown(attach, chord);
  expect(await screen.findByText(/Getting ready/)).toBeVisible();
});

describe('sending while dictating', () => {
  it.each([
    ['Enter', 'sent', (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter' })],
    [
      'Alt+Enter',
      'forced',
      (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter', altKey: true }),
    ],
    [
      'the send button',
      'sent',
      () => fireEvent.click(screen.getByRole('button', { name: /^Send/ })),
    ],
  ])('a chat waits for the last words after %s', async (_name, how, send) => {
    const sent = renderChat();
    const box = await sayHalf();
    send(box);
    await waitFor(() => expect(finished).toBe(true));
    expect(sent).toEqual([]);
    say('final', 'Tell the docs chat yes.');
    close();
    expect(sent).toEqual([`${how}: Tell the docs chat yes.`]);
  });

  it('a new chat starts with every word, in the mode chosen while it waited', async () => {
    renderWithTrpc(
      <TooltipProvider>
        <NewChatForm />
      </TooltipProvider>,
      answer,
    );
    const box = await sayHalf();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(finished).toBe(true));
    expect(created).toEqual([]);
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    say('final', 'Tell the docs chat yes.');
    close();
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toContain('Tell the docs chat yes.');
    expect(created[0]).toContain('"mode":"plan"');
  });
});
