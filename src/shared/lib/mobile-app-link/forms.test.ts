// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepFormsInside } from './forms';

const SERVED = 'http://127.0.0.1:4101';
const run = (app: string) => window.eval(keepFormsInside(app, SERVED));
/** Where the form would go, asked after its own code has run. */
function sent(html: string): string | null {
  document.body.innerHTML = html;
  const form = document.querySelector('form')!;
  const button = form.querySelector('button');
  form.addEventListener('submit', (event) => event.preventDefault());
  form.requestSubmit(button ?? undefined);
  return button?.getAttribute('formaction') ?? form.getAttribute('action');
}

afterEach(() => void window.eval('if (window.canParse) URL.canParse = window.canParse'));
beforeEach(() => void (document.body.innerHTML = ''));

it('sends a form with the app’s own full address to where the phone serves it', () => {
  run('https://app.example');
  expect(sent('<form method="post" action="https://app.example/save?a=1#b"></form>')).toBe(
    `${SERVED}/save?a=1#b`,
  );
  const button = '<button formaction="https://app.example/draft">Draft</button>';
  expect(sent(`<form action="/save">${button}</form>`)).toBe(`${SERVED}/draft`);
  // A field called "action" hides the form's own.
  expect(sent('<form action="https://app.example/a"><input name="action"></form>')).toBe(
    `${SERVED}/a`,
  );
});

it('knows a local app by each of its names, and leaves every other address alone', () => {
  run('http://127.0.0.1:4100');
  expect(sent('<form action="http://localhost:4100/save"></form>')).toBe(`${SERVED}/save`);
  for (const other of ['http://localhost:4200/save', 'https://elsewhere.example/', '//x:y', ''])
    expect(sent(`<form action="${other}"></form>`)).toBe(other);
  expect(sent('<form></form>')).toBeNull();
});

it('works on iOS 16, and leaves an address it can’t read alone', () => {
  // In the page's own words, as its URL is not this file's.
  window.eval('window.canParse = URL.canParse; URL.canParse = undefined');
  expect(window.eval('typeof URL.canParse')).toBe('undefined');
  run('https://app.example');
  expect(sent('<form action="https://app.example/save"></form>')).toBe(`${SERVED}/save`);
  expect(sent('<form action="http://["></form>')).toBe('http://[');
});

it('also catches a form that the page’s own code sends', () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
  run('https://app.example');
  document.body.innerHTML = '<form action="https://app.example/save"></form>';
  const form = document.querySelector('form')!;
  form.submit();
  expect(submit).toHaveBeenCalledOnce();
  expect(form.getAttribute('action')).toBe(`${SERVED}/save`);
  submit.mockRestore();
});
