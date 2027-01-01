import { expect, it } from 'vitest';
import { closedFrame, closedPage, pictureFrame } from './frame';

const CARD = '<div>Card</div>';

it('lets a drawing on the phone load nothing and go nowhere', () => {
  const { source, onShouldStartLoadWithRequest } = closedPage(CARD);
  expect(source.html).toContain("default-src 'none'");
  expect(source.html).toContain(CARD);
  expect(onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true);
  expect(onShouldStartLoadWithRequest({ url: 'https://example.com' })).toBe(false);
});

it('gives a drawing in the web preview no scripts, and fits it once it is there', () => {
  const { sandbox, srcDoc, onLoad } = closedFrame(CARD);
  expect(sandbox).toBe('allow-same-origin');
  expect(srcDoc).toContain("default-src 'none'");
  const style = { zoom: '', visibility: 'hidden' };
  const contentDocument = {
    getElementById: () => ({ offsetWidth: 400, offsetHeight: 100, style }),
    documentElement: { clientWidth: 200, clientHeight: 100 },
  };
  onLoad({ currentTarget: { contentDocument } });
  expect(style.visibility).toBe('visible');
  expect(Number(style.zoom)).toBeLessThan(1);
  expect(() => onLoad({ currentTarget: { contentDocument: null } })).not.toThrow();
});

it('puts a drawing on dimmer paper in dark mode', () => {
  expect(pictureFrame(true).backgroundColor).not.toBe(pictureFrame(false).backgroundColor);
});
