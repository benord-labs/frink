import { describe, expect, it } from 'vitest';
import { chatOnScreen } from './chat-on-screen';

const shown = {
  activeOverlay: null,
  isSplitShown: false,
  paneChatId: 'pane',
  selectedChatId: 'selected',
};

describe('chatOnScreen', () => {
  it('is the selected chat', () => {
    expect(chatOnScreen(shown)).toBe('selected');
  });

  it('is the active pane’s chat in split view', () => {
    expect(chatOnScreen({ ...shown, isSplitShown: true })).toBe('pane');
  });

  it('is nothing while a page covers the chat', () => {
    expect(chatOnScreen({ ...shown, activeOverlay: 'flows' })).toBeNull();
  });
});
