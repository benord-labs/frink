import { describe, expect, it } from 'vitest';
import type {
  BrowserEditChange,
  BrowserEditHandoff,
  PickedElement,
} from '../../../shared/types/browser';
import { pageEditMessage } from './page-edit';

const element = (id: string, text: string): PickedElement => ({
  id,
  label: `Button “${text}”`,
  url: 'http://localhost:5173/',
  selector: 'button',
  tag: 'button',
  text,
  outerHtml: `<button>${text}</button>`,
  rect: { x: 0, y: 0, width: 80, height: 32 },
  components: [],
  source: null,
  styles: {},
  cropDataUrl: null,
});

const change = (
  part: number,
  property: BrowserEditChange['property'],
  before: string[],
  after: string,
) => ({
  id: `p${part}:${property}`,
  part,
  label: '',
  property,
  before,
  after,
  gone: false,
});

function handoff(pictures: boolean): BrowserEditHandoff {
  return {
    parts: [
      {
        element: element('a1', 'Harbour Kites'),
        changes: [change(1, 'font-size', ['34px'], '40px')],
      },
      {
        element: element('b2', 'Start free trial'),
        changes: [
          change(2, 'padding-y', ['8px', '16px'], '12px'),
          change(2, 'words', ['Start free trial'], 'Try it free'),
        ],
      },
    ],
    before: pictures ? 'data:image/jpeg;base64,QkVGT1JF' : null,
    after: pictures ? 'data:image/jpeg;base64,QUZURVI=' : null,
    viewport: { width: 1280, height: 800 },
    appearance: 'dark',
  };
}

describe('pageEditMessage', () => {
  it('lists the changes by part in Frink’s words, and keeps retyped page words in the part note', () => {
    const message = pageEditMessage(handoff(true));
    const lines = message.text.split('\n');
    expect(lines[0]).toBe(
      'Make these design changes in the code. The first picture shows the page before them, the second after.',
    );
    expect(lines[1]).toBe('Part 1: font-size 34px → 40px');
    expect(lines[2]).toBe(
      'Part 2: padding-top 8px → 12px, padding-bottom 16px → 12px; its words, exactly as “New words” in Part 2 gives them',
    );
    expect(lines[3]).toBe('The page was 1280 × 800 px, in its dark theme.');
    expect(message.text).not.toContain('Try it free');
    expect(message.text).not.toContain('Start free trial');
    expect(message.contexts.map((context) => context.source)).toEqual([
      'page-part:a1',
      'page-part:b2',
    ]);
    expect(message.contexts[1]?.text).toMatch(
      /\nNew words \(replace its text with exactly this\): "Try it free"$/,
    );
    expect(message.images.map((image) => image.filename)).toEqual([
      'page-edit-before-a1.jpg',
      'page-edit-after-a1.jpg',
    ]);
  });

  it('drops the pictures and the sentence about them when a capture failed', () => {
    const message = pageEditMessage(handoff(false));
    expect(message.images).toEqual([]);
    expect(message.text).not.toContain('picture');
  });
});
