// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createEditorWords } from './words-in-editor';

// In jsdom because, like a browser, it moves the caret when the text around it changes.
it('keeps phrases in order while the caret is in the message but the keyboard is elsewhere', () => {
  Element.prototype.scrollIntoView = () => {};
  document.body.innerHTML = '<div contenteditable="true">Zero. End.</div>';
  const box = document.querySelector('div');
  const text = box?.firstChild;
  if (!box || !text) throw new Error('no message box');
  window.getSelection()?.collapse(text, 'Zero.'.length);
  const words = createEditorWords(box);
  words.live('on');
  words.settle('One.');
  words.live('tw');
  words.settle('Two.');
  expect(document.activeElement).not.toBe(box);
  expect(box.textContent).toBe('Zero. One. Two. End.');
});
