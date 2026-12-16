import { describe, expect, it } from 'vitest';
import {
  BrowserUrlError,
  isLoopbackHost,
  normalizeAgentUrl,
  OPAQUE_ORIGIN,
  resolveAddressBarInput,
  toOrigin,
  topDocumentOrigin,
} from './origin';

describe('isLoopbackHost', () => {
  it('accepts every loopback spelling a dev server is reached by', () => {
    for (const host of [
      'localhost',
      'LOCALHOST.',
      'app.localhost',
      '127.0.0.1',
      '127.8.9.10',
      '::1',
      '[::1]',
    ]) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
  });

  it('rejects public hosts and look-alikes of loopback', () => {
    for (const host of [
      'localhost.evil.com',
      'evil-localhost',
      '127.0.0.256',
      '128.0.0.1',
      '0.0.0.0',
      '10.0.0.1',
      '',
    ]) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });
});

describe('toOrigin', () => {
  it('returns the origin of web URLs and null for everything else', () => {
    expect(toOrigin('https://github.com/a/b?c#d')).toBe('https://github.com');
    expect(toOrigin('http://localhost:5173/x')).toBe('http://localhost:5173');
    expect(toOrigin('about:blank')).toBeNull();
    expect(toOrigin('file:///etc/passwd')).toBeNull();
    expect(toOrigin('not a url')).toBeNull();
  });
});

describe('topDocumentOrigin', () => {
  it('gives every top-level document its real origin, and none only to a fresh blank page', () => {
    const cases: Array<[url: string, frameOrigin: string | undefined, origin: string | null]> = [
      ['https://x.example/a', 'https://x.example', 'https://x.example'],
      ['https://x.example/a', 'null', 'https://x.example'],
      ['blob:https://x.example/0b5e', 'https://x.example', 'https://x.example'],
      ['blob:null/0b5e', undefined, OPAQUE_ORIGIN],
      ['', undefined, null],
      ['about:blank', undefined, null],
      ['about:blank', 'null', null],
      ['about:blank#top', 'null', null],
      ['about:blank', 'https://x.example', 'https://x.example'],
      ['about:blank', 'file://', OPAQUE_ORIGIN],
      ['about:srcdoc', 'https://x.example', OPAQUE_ORIGIN],
      ['data:text/html,<p>hi', 'null', OPAQUE_ORIGIN],
      ['filesystem:https://x.example/temporary/a.html', undefined, OPAQUE_ORIGIN],
      ['view-source:https://x.example/', undefined, OPAQUE_ORIGIN],
      ['file:///etc/passwd', 'file://', OPAQUE_ORIGIN],
      ['chrome-error://chromewebdata/', undefined, OPAQUE_ORIGIN],
    ];
    for (const [url, frameOrigin, origin] of cases) {
      expect(topDocumentOrigin(url, frameOrigin), `${url} in ${frameOrigin}`).toBe(origin);
    }
  });
});

describe('normalizeAgentUrl', () => {
  it('gives bare loopback hosts http and other bare hosts https', () => {
    expect(normalizeAgentUrl('localhost:5173/signup').href).toBe('http://localhost:5173/signup');
    expect(normalizeAgentUrl('127.1:3000').href).toBe('http://127.0.0.1:3000/');
    expect(normalizeAgentUrl('[::1]:8080').href).toBe('http://[::1]:8080/');
    expect(normalizeAgentUrl('example.com/docs').href).toBe('https://example.com/docs');
  });

  it('keeps an explicit http(s) scheme and allows about:blank', () => {
    expect(normalizeAgentUrl('http://example.com').href).toBe('http://example.com/');
    expect(normalizeAgentUrl(' about:blank ').href).toBe('about:blank');
  });

  it('refuses every other scheme', () => {
    for (const input of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,hi',
      'mailto:a@b.co',
      'chrome://settings',
      '',
    ]) {
      expect(() => normalizeAgentUrl(input), input).toThrow(BrowserUrlError);
    }
  });
});

describe('resolveAddressBarInput', () => {
  it('opens anything shaped like an address', () => {
    expect(resolveAddressBarInput('localhost:5173')).toBe('http://localhost:5173/');
    expect(resolveAddressBarInput('localhost')).toBe('http://localhost/');
    expect(resolveAddressBarInput('github.com/frink')).toBe('https://github.com/frink');
    expect(resolveAddressBarInput('https://example.com/a b')).toBe('https://example.com/a%20b');
  });

  it('searches for words and refuses non-web schemes', () => {
    expect(resolveAddressBarInput('react hooks')).toBe('https://duckduckgo.com/?q=react%20hooks');
    expect(resolveAddressBarInput('note: ship it')).toBe(
      'https://duckduckgo.com/?q=note%3A%20ship%20it',
    );
    expect(resolveAddressBarInput('vite')).toBe('https://duckduckgo.com/?q=vite');
    expect(() => resolveAddressBarInput('file:///etc/passwd')).toThrow(BrowserUrlError);
    expect(() => resolveAddressBarInput('   ')).toThrow(BrowserUrlError);
  });
});
