import { expect, it } from 'vitest';
import { servedAt, whereTo } from './where-to';

const ORIGIN = 'http://127.0.0.1:4100';
const load = (url: string, more: Partial<Parameters<typeof whereTo>[0]> = {}) =>
  whereTo({ url, navigationType: 'click', isTopFrame: true, ...more }, ORIGIN);

it('keeps the app’s own pages, and only those, inside', () => {
  expect(load(`${ORIGIN}/item?id=4`)).toBe('here');
  expect(load(ORIGIN)).toBe('here');
  expect(load('about:blank')).toBe('here');
  for (const url of [
    'https://example.com/',
    'http://127.0.0.1:41000/',
    'http://127.0.0.1:4100.example.com/',
    'http://127.0.0.1:4100@example.com/',
    'http://localhost:4100/',
    'mailto:shop@example.com',
  ])
    expect(load(url)).toBe('outside');
});

it('leaves what a page embeds alone', () => {
  expect(load('https://example.com/map', { isTopFrame: false })).toBe('here');
});

it('never sends a form a second time by itself', () => {
  expect(load(`${ORIGIN}/add`, { navigationType: 'formsubmit' })).toBe('here');
  expect(load(`${ORIGIN}/add`, { navigationType: 'formresubmit' })).toBe('again');
});

it('knows the app by its own full address, wherever the phone serves it', () => {
  const at = (url: string, app = 'http://127.0.0.1:4100') =>
    servedAt(url, app, 'http://127.0.0.1:4101');
  expect(at('http://localhost:4100/item?id=4#top')).toBe('http://127.0.0.1:4101/item?id=4#top');
  expect(at('http://127.0.0.1:4100/')).toBe('http://127.0.0.1:4101/');
  expect(at('https://app.example/a', 'https://app.example')).toBe('http://127.0.0.1:4101/a');
  for (const url of [
    'http://localhost:4200/',
    'https://localhost:4100/',
    'http://localhost.example.com:4100/',
    'https://example.com/',
    'mailto:shop@example.com',
  ])
    expect(at(url)).toBeNull();
});
