import { describe, expect, it } from 'vitest';
import { FIT_PICTURE, fitPicture, pictureDocument, safePicture } from './picture';

const CARD = '<div style="padding:8px"><b>18°</b><svg><path d="M0 0"/></svg><br></div>';

describe('safePicture', () => {
  it('keeps a drawing made of shapes and words', () => {
    expect(safePicture.parse(CARD)).toBe(CARD);
  });

  it.each([
    '<img src=x>',
    '<a href="https://example.com">x</a>',
    '<script>x</script>',
    '<style>@import "x"</style>',
    '<link rel=stylesheet href=x>',
    '<iframe></iframe>',
    '<form></form>',
    '<meta http-equiv=refresh>',
    '<svg><use href="x"/></svg>',
    '<svg><foreignObject></foreignObject></svg>',
    '<div><IMG src=x></div>',
    '<!-- x -->',
    '<div',
  ])('drops the whole drawing for %s', (html) => {
    expect(safePicture.parse(`${CARD}${html}`)).toBeUndefined();
  });

  it.each([undefined, null, 7, {}, '', 'words alone', `<b>${'a'.repeat(12_001)}</b>`])(
    'drops %j',
    (value) => {
      expect(safePicture.parse(value)).toBeUndefined();
    },
  );
});

describe('pictureDocument', () => {
  it('forbids everything but inline styles, before the drawing starts', () => {
    const page = pictureDocument(CARD);
    const policy = page.indexOf(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(policy).toBeGreaterThan(0);
    expect(policy).toBeLessThan(page.indexOf(CARD));
  });
});

/** As much of a page as fitting a drawing reads and writes. */
function page(drawn: [number, number], room: [number, number]) {
  const picture = {
    offsetWidth: drawn[0],
    offsetHeight: drawn[1],
    style: { transform: '', visibility: 'hidden' },
  };
  return {
    picture,
    document: {
      getElementById: () => picture,
      documentElement: { clientWidth: room[0], clientHeight: room[1] },
    },
  };
}

describe('fitting a drawing', () => {
  it.each([
    ['too wide', [400, 100], [224, 176], 0.5],
    ['too tall', [100, 304], [224, 176], 0.5],
    ['small', [50, 50], [224, 176], 1],
    ['empty', [0, 0], [224, 176], 1],
    ['a whole long page', [1000, 3040], [224, 176], 0.05],
    ['in no room', [400, 400], [0, 0], 0.01],
  ] as const)('scales one that is %s, the same in both apps', (_, drawn, room, scale) => {
    const desktop = page([...drawn], [...room]);
    fitPicture(desktop.document);
    expect(desktop.picture.style).toEqual({ transform: `scale(${scale})`, visibility: 'visible' });

    const phone = page([...drawn], [...room]);
    new Function('document', 'window', FIT_PICTURE)(phone.document, { addEventListener() {} });
    expect(phone.picture.style).toEqual(desktop.picture.style);
  });
});
