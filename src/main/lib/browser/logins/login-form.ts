/** What the page shows: which fields to fill in, or why there are none for Frink to fill. */
export type FormState =
  | 'both'
  | 'username'
  | 'password'
  /** Making or changing a password. */
  | 'new'
  /** A code by text or app. */
  | 'code'
  | 'none'
  /** An error page with no form on it. */
  | 'refused'
  /** Not a page of the site it was meant for. */
  | 'moved'
  /** Its form now sends to another site than it did. */
  | 'elsewhere'
  /** Filled in, but with nothing to send it with. */
  | 'stuck'
  | 'sent';

/** `isBusy`: a field Frink filled in is greyed out, as many sites do until they have an answer. */
export type FormSeen = { state: FormState; sendsTo: string; isBusy?: boolean };

type FillAsk = { do: 'fill'; username: string; password: string; sendsTo: string };

export type FormAsk = { origin: string } & (
  | { do: 'look' }
  | { do: 'clear' | 'echoes'; password: string }
  | FillAsk
);

/** Runs inside the page, as text, in a world the page's own code can't reach, so it can use nothing
 * from outside itself. It checks the site in the same step as it types. */
export async function loginForm(ask: FormAsk): Promise<FormSeen> {
  // SAFETY: only this function sets it, in a world of its own.
  const own = globalThis as typeof globalThis & { filled?: HTMLInputElement[]; hasTyped?: boolean };
  const filled = (own.filled ??= []);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const put = (field: HTMLInputElement, value: string) => {
    field.focus();
    setValue?.call(field, value);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const seen = (state: FormState, sendsTo = ask.origin): FormSeen => ({ state, sendsTo });

  const echoes = (password: string): boolean => {
    // Also where only a script sees it: in the page's own code, or put back in a field.
    const fields = document.querySelectorAll<HTMLInputElement>('input, textarea');
    const text = document.documentElement.textContent ?? '';
    const shown = [document.title, location.href, text, ...[...fields].map(({ value }) => value)];
    const forms = [password, encodeURIComponent(password), JSON.stringify(password).slice(1, -1)];
    return forms.some((form) => shown.some((place) => place.includes(form)));
  };
  const isSitePage = (): boolean => {
    // A blob: page and a sandboxed one carry the site's name without being its page.
    const isSite = self.origin === ask.origin && location.origin === ask.origin;
    return window.top === window && isSite && /^https?:$/.test(location.protocol);
  };

  const isShown = (el: HTMLElement) => {
    const { width, height, right, bottom } = el.getBoundingClientRect();
    const isOnPage = width > 1 && height > 1 && right > 0 && bottom + scrollY > 0;
    return isOnPage && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  };
  const everything = (root: ParentNode): Element[] =>
    [...root.querySelectorAll('*')].flatMap((el) =>
      el.shadowRoot ? [el, ...everything(el.shadowRoot)] : [el],
    );
  /** Says whether a field still held the password, as the page can put it back. A page sees which of
   * its fields are emptied, so one that never got the password would learn it: none are searched. */
  const clear = (password: string): boolean => {
    const inputs = everything(document).filter((el) => el instanceof HTMLInputElement);
    const holding = inputs.filter(
      (el) => own.hasTyped && password !== '' && [el.defaultValue, el.value].includes(password),
    );
    for (const field of filled.splice(0)) put(field, '');
    // A page can draw its form again with the password in it, also as what "reset" goes back to.
    for (const field of holding) {
      if (field.defaultValue === password) field.removeAttribute('value');
      if (field.value === password) put(field, '');
    }
    return holding.length > 0;
  };
  const isField = (el: Element): el is HTMLInputElement =>
    el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isShown(el);
  const isSender = (el: Element): el is HTMLButtonElement | HTMLInputElement =>
    el instanceof HTMLButtonElement ||
    (el instanceof HTMLInputElement && /^(submit|image)$/.test(el.type));
  /** Not a button for something else, such as Reset. One that says nothing sends its form. */
  const sends = (el: HTMLButtonElement | HTMLInputElement) => /^(submit|image)$/.test(el.type);
  const isFor = (el: HTMLInputElement, use: RegExp) =>
    use.test(el.getAttribute('autocomplete') ?? '');
  const isPassword = (el: HTMLInputElement) =>
    el.type === 'password' && !isFor(el, /one-time|cc-/i);
  const isCode = (el: HTMLInputElement) => isFor(el, /one-time-code/i);

  /** `fields` in the order of the page. */
  const usernameIn = (fields: HTMLInputElement[], password?: HTMLInputElement) => {
    const isText = (el: HTMLInputElement) => /^(text|email|tel)$/.test(el.type) && !isCode(el);
    const texts = fields.filter(isText);
    if (password) {
      const earlier = fields.slice(0, fields.indexOf(password)).filter(isText);
      const before = earlier.filter((el) => el.form === password.form);
      return before.find((el) => isFor(el, /username|email/i)) ?? before.at(-1);
    }
    const named = /user|e-?mail|log-?in|account|identifier/i;
    const isNamed = (el: HTMLInputElement) =>
      el.type === 'email' || named.test(`${el.name} ${el.id}`);
    return texts.find((el) => isFor(el, /username/i)) ?? texts.find(isNamed);
  };
  const buttonIn = (all: Element[], last?: HTMLInputElement) => {
    const form = last?.form ?? null;
    const buttons = all.filter(isSender).filter((el) => el.form === form && isShown(el));
    const after = last ? buttons.filter((el) => all.indexOf(el) > all.indexOf(last)) : [];
    if (!form) {
      // Without a form nothing says which one sends, and "Show" or "Forgot password?" can come first.
      const wordsOf = (el: HTMLElement) =>
        el.textContent?.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') ?? '';
      const named = after.filter((el) => el.type !== 'reset' && el.textContent?.trim());
      return (
        named.find((el) => /^(log ?[io]n|sign ?in)$/i.test(wordsOf(el))) ??
        named.find((el) => !/^(show|hide|forgot|reset)\b/i.test(wordsOf(el))) ??
        named[0]
      );
    }
    return (
      after.find((el) => el.getAttribute('type') === 'submit') ??
      after.filter(sends).at(-1) ??
      buttons.find(sends)
    );
  };
  const stateOf = (fields: HTMLInputElement[], username?: Element): FormState => {
    const passwords = fields.filter(isPassword);
    if (passwords.length > 1 || passwords.some((el) => isFor(el, /new-password/i))) return 'new';
    if (passwords.length > 0) return username ? 'both' : 'password';
    if (fields.some(isCode)) return 'code';
    return username ? 'username' : 'none';
  };
  const read = () => {
    const all = everything(document);
    const fields = all.filter(isField);
    const password = fields.find(isPassword);
    const username = usernameIn(fields, password);
    const last = password ?? username;
    const form = last?.form;
    const button = buttonIn(all, last);
    // An input named "action" hides the form's own property, so attributes are read.
    const action = button?.getAttribute('formaction') ?? form?.getAttribute('action');
    const target = new URL(action || location.href, document.baseURI);
    const sendsTo = target.protocol === 'javascript:' ? ask.origin : target.origin;
    return { state: stateOf(fields, username), sendsTo, username, password, form, button };
  };
  type Page = ReturnType<typeof read>;

  const isErrorPage = (): boolean => {
    const [visit] = performance.getEntriesByType('navigation');
    return visit && 'responseStatus' in visit && Number(visit.responseStatus) >= 400;
  };
  const typeIn = (page: Page, login: FillAsk) => {
    if (page.username) {
      filled.push(page.username);
      put(page.username, login.username);
    }
    if (page.password) {
      filled.push(page.password);
      own.hasTyped = true;
      // Dots stay dots when the page has a "show password" button.
      page.password.style.setProperty('-webkit-text-security', 'disc', 'important');
      put(page.password, login.password);
    }
  };
  const send = ({ form, button }: Page) => {
    // A form that would put the password in the address sends it in the request instead.
    form?.setAttribute('method', 'post');
    if (button?.hasAttribute('formmethod')) button.setAttribute('formmethod', 'post');
    // After this answer, which a page that leaves at once would lose.
    setTimeout(() => {
      if (button) button.click();
      else if (form) HTMLFormElement.prototype.requestSubmit.call(form);
    }, 0);
  };
  const fill = async (page: Page, login: FillAsk): Promise<FormSeen> => {
    if (page.sendsTo !== login.sendsTo) return seen('elsewhere', page.sendsTo);
    // Leaving for the next page empties them too, so going back never brings the password back.
    addEventListener('pagehide', () => clear(login.password));
    typeIn(page, login);
    let now = read();
    for (let waited = 0; now.button?.disabled && waited < 2_000; waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      now = read();
    }
    const isStuck = (!now.form && !now.button) || now.button?.disabled;
    if (now.sendsTo !== login.sendsTo || isStuck) {
      clear(login.password);
      return seen(now.sendsTo === login.sendsTo ? 'stuck' : 'elsewhere', now.sendsTo);
    }
    send(now);
    return seen('sent', now.sendsTo);
  };

  if (ask.do === 'echoes') return seen(echoes(ask.password) ? 'sent' : 'none');
  // Nothing of Frink's is on another site's page.
  if (!isSitePage()) return seen(ask.do === 'clear' ? 'none' : 'moved');
  if (ask.do === 'clear') return seen(clear(ask.password) ? 'password' : 'none');
  const page = read();
  if (page.state === 'none' && isErrorPage()) return seen('refused');
  const isFillable = /^(both|username|password)$/.test(page.state);
  if (ask.do === 'fill' && isFillable) return fill(page, ask);
  const isGrey = (el: HTMLInputElement) => (el.disabled || el.readOnly) && isShown(el);
  // A page that goes on to ask for more can keep the earlier fields, greyed out.
  const isBusy = /^(none|username)$/.test(page.state) && filled.some(isGrey);
  const now = seen(page.state, page.sendsTo);
  return isBusy ? { ...now, isBusy } : now;
}
