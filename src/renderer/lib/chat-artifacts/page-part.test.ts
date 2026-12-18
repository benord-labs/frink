import { describe, expect, it } from 'vitest';
import type { PickedElement } from '../../../shared/types/browser';
import { pickedElementItems, splitPageParts } from './page-part';

const element: PickedElement = {
  id: 'a1',
  label: 'Button “Save”',
  url: 'http://localhost:3000/settings',
  selector: 'form > button.save',
  tag: 'button',
  text: 'Save',
  outerHtml: '<button class="save">Save</button>',
  rect: { x: 0, y: 0, width: 80.4, height: 32 },
  components: ['SaveButton', 'SettingsForm'],
  source: { file: 'src/SaveButton.tsx', line: 12, approximate: true },
  styles: { color: 'red', padding: '8px' },
  cropDataUrl: 'data:image/jpeg;base64,AAEC',
};

describe('pickedElementItems', () => {
  it('gives a picked part one context, its label first, and a picture named for it', () => {
    const [context, image] = pickedElementItems(element);
    expect(context).toEqual({
      kind: 'context',
      source: 'page-part:a1',
      text: [
        'Button “Save”',
        'Page: http://localhost:3000/settings',
        'Element: <button>, 80 × 32 px',
        'Source: SaveButton in src/SaveButton.tsx:≈12',
        'Selector: form > button.save',
        'Styles: color: red; padding: 8px',
        'HTML: <button class="save">Save</button>',
      ].join('\n'),
    });
    expect(image?.kind === 'image' && [image.file.name, image.file.type]).toEqual([
      'page-part-a1.jpg',
      'image/jpeg',
    ]);
  });

  it('names the components when the source file is unknown, and adds no picture off screen', () => {
    const items = pickedElementItems({ ...element, source: null, cropDataUrl: null });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      text: expect.stringContaining('\nComponents: SaveButton < SettingsForm\n'),
    });
  });
});

describe('splitPageParts', () => {
  it('numbers page parts among themselves and takes their pictures out of the images', () => {
    const quote = { id: 'q', text: 'words', sourceMessageId: 'message-1' };
    const first = { id: 'c1', text: 'Box', sourceMessageId: 'page-part:a1' };
    const second = { id: 'c2', text: 'Link', sourceMessageId: 'page-part:b2' };
    const screenshot = { id: 'i1', filename: 'screenshot.png' };
    const picture = { id: 'i2', filename: 'page-part-b2.jpg' };
    expect(splitPageParts([first, quote, second], [screenshot, picture])).toEqual({
      parts: [
        { context: first, number: 1, picture: null },
        { context: second, number: 2, picture },
      ],
      others: [quote],
      images: [screenshot],
    });
  });
});
