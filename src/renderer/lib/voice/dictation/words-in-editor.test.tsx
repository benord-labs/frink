// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AgentsMentionsEditor,
  type AgentsMentionsEditorHandle,
} from '../../../features/agents/mentions';
import { findChatInput } from '../../focus-chat-input';
import { installFakeTyping } from '../../test-utils/fake-microphone';
import { createEditorWords } from './words-in-editor';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function renderEditor(value = '') {
  const editor = createRef<AgentsMentionsEditorHandle>();
  const onContentChange = vi.fn();
  render(
    <>
      <AgentsMentionsEditor
        ref={editor}
        onTrigger={() => {}}
        onCloseTrigger={() => {}}
        onContentChange={onContentChange}
      />
      <input />
    </>,
  );
  const box = findChatInput();
  if (!box || !editor.current) throw new Error('no editor');
  const handle = editor.current;
  if (value) act(() => handle.setValue(value));
  const words = createEditorWords(box);
  return {
    box,
    handle,
    onContentChange,
    live: (text: string) => act(() => words.live(text)),
    settle: (text?: string) => act(() => words.settle(text)),
  };
}

function caretAt(node: Node | null, offset: number): void {
  if (node) window.getSelection()?.collapse(node, offset);
}

function caretText(): string {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const box = findChatInput();
  if (!range || !box) return '';
  range.setStart(box, 0);
  return range.toString();
}

beforeEach(installFakeTyping);
afterEach(cleanup);

describe('dictated words in the message box', () => {
  it('shows live words as part of the message, then settles them', () => {
    const { box, handle, onContentChange, live, settle } = renderEditor();
    box.focus();
    live('tell the');
    expect(handle.getValue()).toBe('tell the');
    expect(onContentChange).toHaveBeenLastCalledWith(true);
    live('Tell the docs chat');
    expect(handle.getValue()).toBe('Tell the docs chat');
    settle('Tell the docs chat yes.');
    expect(handle.getValue()).toBe('Tell the docs chat yes.');
    expect(box.querySelector('[data-dictation]')).toBeNull();
    live('And');
    settle('And stop.');
    expect(handle.getValue()).toBe('Tell the docs chat yes. And stop.');
    expect(caretText()).toBe('Tell the docs chat yes. And stop.');
  });

  it('writes at the caret, with spaces only where they are missing', () => {
    const { box, handle, live, settle } = renderEditor('fix today');
    box.focus();
    caretAt(box.firstChild, 4);
    live('the footer');
    settle('the footer');
    expect(handle.getValue()).toBe('fix the footer today');
    expect(caretText()).toBe('fix the footer ');
  });

  it('keeps a mention whole and writes after it', () => {
    const { box, handle, settle } = renderEditor('@[file:local:src/send.ts]');
    box.focus();
    settle('is wrong');
    expect(handle.getValue()).toBe('@[file:local:src/send.ts] is wrong');
  });

  it('leaves the caret where the person moved it', () => {
    const { box, handle, live, settle } = renderEditor('before');
    box.focus();
    caretAt(box, box.childNodes.length);
    live('spoken');
    caretAt(box.firstChild, 2);
    settle('spoken');
    expect(handle.getValue()).toBe('before spoken');
    expect(caretText()).toBe('be');
  });

  it('writes at the end without taking the keyboard from another field', () => {
    const { handle, live, settle } = renderEditor('hello');
    const other = document.querySelector('input');
    other?.focus();
    window.getSelection()?.removeAllRanges();
    live('there');
    settle('there');
    expect(handle.getValue()).toBe('hello there');
    expect(document.activeElement).toBe(other);
  });

  it('starts again when the message was cleared under it', () => {
    const { handle, live, settle } = renderEditor();
    live('first');
    act(() => handle.clear());
    settle();
    expect(handle.getValue()).toBe('');
    live('second');
    settle();
    expect(handle.getValue()).toBe('second');
  });
});
