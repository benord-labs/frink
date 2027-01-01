import { z } from 'zod';
import { escapeRegExp } from '../../../../shared/utils/escape-regexp';

/** Whether a password can be told from an ordinary word. Hiding "admin" would break every address
 * and path that says it. */
export const isTelling = (password: string): boolean =>
  password.length >= 12 ||
  (password.length >= 6 && /[a-z]/i.test(password) && /[^a-z]/i.test(password));

const HIDDEN = '••••';

/** Every way a password used since Frink started may be written in what a page gives back. */
const forms = new Set<string>();

const HTML = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
  ["'", '&#39;'],
]);

/** Every way a login's password may be written on its way. */
export function spellings(username: string, password: string): string[] {
  const url = encodeURIComponent(password);
  const html = password.replace(/[&<>"']/g, (char) => HTML.get(char) ?? char);
  const base64 = [password, `${username}:${password}`].map((text) =>
    Buffer.from(text).toString('base64'),
  );
  const form = new URLSearchParams({ p: password }).toString().slice(2);
  return [password, url, form, html, JSON.stringify(password).slice(1, -1), ...base64];
}

/** From now on nothing the browser gives an agent says this password. Call it before it is typed. */
export function hideFromAgents({ username, password }: { username: string; password: string }) {
  if (!isTelling(password)) return;
  for (const form of spellings(username, password)) forms.add(form);
}

export const hidesPasswords = (): boolean => forms.size > 0;

/** Whether `text` says a password that was used, also with its letters spread out. */
export function isTold(text: string): boolean {
  const tight = text.replace(/\s+/g, '');
  return [...forms].some((form) => tight.includes(form.replace(/\s+/g, '')));
}

/** `text` without any password that was used. */
export function scrub(text: string): string {
  let clean = text;
  // The longest first, so a form that holds another goes as a whole.
  for (const form of [...forms].sort((a, b) => b.length - a.length)) {
    clean = clean.replaceAll(form, HIDDEN);
  }
  return clean;
}

/** `text` for a card that asks for a yes. Its own dots look a little different there, or a page could
 * put the password where the owner said yes to dots. */
export function scrubShown(text: string): string {
  const all = [...forms].sort((a, b) => b.length - a.length).map(escapeRegExp);
  if (all.length === 0) return text.replaceAll('•', '∙');
  const parts = text.split(new RegExp(all.join('|')));
  return parts.map((part) => part.replaceAll('•', '∙')).join(HIDDEN);
}

const isObject = <T>(value: T): value is T & object => Object(value) === value;

/** The same for every text in a plain value, but not the bytes of a picture. */
export function scrubAll<T>(value: T, clean: (text: string) => string = scrub): T {
  if (forms.size === 0 && clean === scrub) return value;
  const text = z.string().safeParse(value);
  if (text.success) {
    // SAFETY: a text for a text.
    return clean(text.data) as T;
  }
  if (Array.isArray(value)) {
    // SAFETY: a list of the same things, with only their texts changed.
    return value.map((item) => scrubAll(item, clean)) as T;
  }
  if (!isObject(value)) return value;
  if ('type' in value && value.type === 'image') return value;
  const entries = Object.entries(value).map(([key, item]) => [key, scrubAll(item, clean)]);
  // SAFETY: the same keys, with only the texts under them changed.
  return Object.fromEntries(entries) as T;
}

export function forgetScrubForTests(): void {
  forms.clear();
}
