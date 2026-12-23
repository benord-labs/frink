// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anchorTo } from './anchor';

/** A chat 1,000 wide and 600 tall, with one message in its middle column. */
function chatWith(messageRight: number) {
  document.body.innerHTML = `<div data-chat-container><div data-assistant-message-id="m">
    <p>First take the lock file away.</p><button data-explain-reply></button></div></div>`;
  const find = (selector: string) => {
    const found = document.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector}`);
    return found;
  };
  const message = find('[data-assistant-message-id]');
  find('[data-chat-container]').getBoundingClientRect = () => new DOMRect(0, 0, 1_000, 600);
  message.getBoundingClientRect = () => new DOMRect(100, 0, messageRight - 100, 900);
  find('[data-explain-reply]').getBoundingClientRect = () => new DOMRect(100, 880, 24, 24);
  const words = document.createRange();
  const text = find('p').firstChild;
  if (!text) throw new Error('no text');
  words.setStart(text, 15);
  words.setEnd(text, 24);
  return { message, words };
}

let shown: Range[];
beforeEach(() => {
  shown = [];
  vi.stubGlobal(
    'Highlight',
    class {
      constructor(range: Range) {
        shown.push(range);
      }
    },
  );
  vi.stubGlobal('CSS', { highlights: new Map() });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    return this.toString() === 'lock file' ? new DOMRect(200, 50, 80, 20) : new DOMRect();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('anchorTo', () => {
  it('sits beside the messages when there is room, else on the side of the words that has it', () => {
    const roomy = chatWith(600);
    const beside = anchorTo(roomy.message, roomy.words);
    expect(beside.side()).toBe('right');
    expect(beside.getBoundingClientRect()).toMatchObject({ y: 50, right: 600 });

    const narrow = chatWith(900);
    const under = anchorTo(narrow.message, narrow.words);
    expect(under.side()).toBe('bottom');
    expect(under.getBoundingClientRect()).toMatchObject({ x: 200, y: 50, right: 280 });

    // The Explain button is near the end of the chat, where a whole answer would not fit under it.
    expect(anchorTo(narrow.message, null).side()).toBe('top');
  });

  it('finds the words again, and highlights them, after the message is redrawn', () => {
    const { message, words } = chatWith(900);
    const anchor = anchorTo(message, words);
    const paragraph = message.querySelector('p');
    paragraph?.replaceChildren(
      'First take the ',
      Object.assign(document.createElement('b'), { textContent: 'lock' }),
      ' file away. Then start it.',
    );
    // A browser empties a range whose text is taken away; happy-dom leaves it as it was.
    words.selectNodeContents(message);
    words.collapse(true);
    shown = [];

    expect(anchor.getBoundingClientRect()).toMatchObject({ x: 200, y: 50 });
    expect(shown.at(-1)?.toString()).toBe('lock file');
  });

  it('uses the last line on screen of a selection too tall to sit beside', () => {
    const { message, words } = chatWith(900);
    vi.mocked(Range.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(100, 0, 500, 900));
    vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue(
      // SAFETY: only read by spreading it.
      [0, 560, 880].map((y) => new DOMRect(100, y, 500, 20)) as never,
    );
    expect(anchorTo(message, words).getBoundingClientRect().y).toBe(560);
  });

  it('leaves the screen while a side panel hides the chat, and comes back after', () => {
    const { message, words } = chatWith(900);
    const anchor = anchorTo(message, words);
    message.style.visibility = 'hidden';
    expect(anchor.getBoundingClientRect().right).toBeLessThan(0);
    message.style.visibility = '';
    expect(anchor.getBoundingClientRect().x).toBe(200);
  });

  it('follows the Explain button when a whole reply is explained', () => {
    expect(anchorTo(chatWith(900).message, null).getBoundingClientRect().y).toBe(880);
  });
});
