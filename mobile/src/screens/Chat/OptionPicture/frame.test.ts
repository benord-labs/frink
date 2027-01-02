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

it('listens for messages, without which an iPhone never fits the drawing and it stays hidden', () => {
  expect(closedPage(CARD)).toMatchObject({
    injectedJavaScript: expect.stringContaining("visibility = 'visible'"),
    onMessage: expect.any(Function),
  });
});

it('gives a drawing in the web preview no scripts, and fits it once it is there', () => {
  const { sandbox, srcDoc, onLoad } = closedFrame(CARD);
  expect(sandbox).toBe('allow-same-origin');
  expect(srcDoc).toContain("default-src 'none'");
  const style = { transform: '', visibility: 'hidden' };
  const contentDocument = {
    getElementById: () => ({ offsetWidth: 400, offsetHeight: 100, style }),
    documentElement: { clientWidth: 200, clientHeight: 100 },
  };
  onLoad({ currentTarget: { contentDocument } });
  expect(style.visibility).toBe('visible');
  expect(style.transform).toBe('scale(0.44)');
  expect(() => onLoad({ currentTarget: { contentDocument: null } })).not.toThrow();
});

it('puts a drawing on dimmer paper in dark mode', () => {
  expect(pictureFrame(true).backgroundColor).not.toBe(pictureFrame(false).backgroundColor);
});
