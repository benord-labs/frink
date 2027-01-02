// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FormAsk, type FormSeen, loginForm } from './login-form';

// The page receives the function as source text, so that text runs here as well as the import.
// SAFETY: it is the source of loginForm itself.
const asText = new Function(`return ${loginForm.toString()}`)() as typeof loginForm;

const SITE = 'https://shop.example';
const LOGIN = { username: 'sam@mail.example', password: 'made-up pass' };
const BOTH = `<input name=email type=email><input id=pw type=password>`;
const SEND = '<button type=submit>Sign in</button>';

const show = (html: string) => {
  document.body.innerHTML = html;
};
let shipped: typeof loginForm;
const look = (origin = SITE) => shipped({ do: 'look', origin });
const fill = (sendsTo = SITE): Promise<FormSeen> =>
  shipped({ do: 'fill', origin: SITE, sendsTo, ...LOGIN } satisfies FormAsk);
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector);

let sent: Array<Record<string, string>>;

beforeEach(() => {
  // SAFETY: happy-dom's own handle, which its page types leave out.
  const { happyDOM } = window as typeof window & { happyDOM: { setURL: (url: string) => void } };
  happyDOM.setURL(`${SITE}/login`);
  vi.stubGlobal('origin', SITE);
  sent = [];
  // There is no layout here: an element is shown unless it says it is hidden.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hidden ? new DOMRect(0, 0, 0, 0) : new DOMRect(10, 10, 200, 30);
  });
  vi.spyOn(HTMLElement.prototype, 'checkVisibility').mockReturnValue(true);
  document.onsubmit = (event) => {
    event.preventDefault();
    const inputs = [...document.querySelectorAll('input')];
    const form = document.querySelector('form');
    sent.push({
      method: form?.getAttribute('method') ?? '',
      ...Object.fromEntries(inputs.map((input) => [input.id || input.name, input.value])),
    });
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.onsubmit = null;
  for (const name of ['filled', 'hasTyped']) Reflect.deleteProperty(globalThis, name);
});

describe.each([
  ['as the page gets it', asText],
  ['as written', loginForm],
])('the login form, %s', (_name, run) => {
  beforeEach(() => {
    shipped = run;
  });

  it.each([
    ['by a button that says no more', '<button>Sign in</button><button type=reset>Reset</button>'],
    ['by one before the fields', null],
  ])('is sent %s, never reset', async (_how, buttons) => {
    const inOrder = buttons ? BOTH + buttons : `<button>In</button>${BOTH}<button type=reset>R`;
    show(`<form>${inOrder}</form>`);
    expect((await fill()).state).toBe('sent');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].pw).toBe(LOGIN.password);
  });

  it.each([
    ['Log in', '<button>Show</button><button>Forgot password?</button><button>Log in</button>'],
    ['Log in →', '<button>Show</button><button>Log in →</button>'],
    ['Continue', '<button>Show</button><button>Continue</button><button>Sign up</button>'],
    ['Submit', '<button>Submit</button><button>Next</button>'],
    ['Enter', '<button>Enter</button><button>Continue</button>'],
    ['Go', '<button>Go</button><button>Sign in with Google</button>'],
    ['Anmelden', '<button>Anmelden</button><button>Passwort vergessen?</button>'],
  ])('is sent by "%s" on a page without a form', async (name, buttons) => {
    show(BOTH + buttons);
    const clicked: Array<string | null> = [];
    document.body.onclick = ({ target }) => {
      if (target instanceof HTMLElement) clicked.push(target.textContent);
    };
    expect((await fill()).state).toBe('sent');
    await vi.waitFor(() => expect(clicked).toEqual([name]));
    document.body.onclick = null;
  });

  describe('what a page asks for', () => {
    it('tells an error page from any other page without a form', async () => {
      // SAFETY: the only part of a visit it reads.
      const answered = (responseStatus: number) => [{ responseStatus }] as never;
      const visits = vi.spyOn(performance, 'getEntriesByType').mockReturnValue(answered(401));
      show('<p>Wrong password</p>');
      expect((await look()).state).toBe('refused');
      show(`<form>${BOTH}${SEND}</form>`);
      expect((await look()).state).toBe('both');
      visits.mockReturnValue(answered(200));
      show('<p>Hello</p>');
      expect((await look()).state).toBe('none');
    });

    it.each([
      ['both', `<form>${BOTH}${SEND}</form>`],
      ['username', `<form><input name=identifier>${SEND}</form>`],
      ['password', `<form><input type=password>${SEND}</form>`],
      ['several', `<form><input type=password><input type=password>${SEND}</form>`],
      [
        'new',
        `<form><input type=password autocomplete=new-password><input type=password>${SEND}</form>`,
      ],
      ['new', `<form><input type=password autocomplete=new-password>${SEND}</form>`],
      [
        'several',
        `<form><input type=password name=oldPassword><input type=password>${SEND}</form>`,
      ],
      ['several', `<form><input type=password autocomplete=current-password><input type=password>`],
      [
        'several',
        `<form>${BOTH}</form><form><input type=password autocomplete=new-password></form>`,
      ],
      ['several', `<form>${'<input type=password>'.repeat(3)}${SEND}</form>`],
      [
        'several',
        `<form><input type=password id=passwordOld><input type=password autocomplete=new-password>`,
      ],
      ['code', `<form><input autocomplete=one-time-code>${SEND}</form>`],
      ['none', `<form><input name=q placeholder=Search>${SEND}</form>`],
      ['none', '<button>Sign in with Google</button><iframe></iframe>'],
      ['none', `<form><input type=password hidden>${SEND}</form>`],
    ])('%s: %s', async (state, html) => {
      show(html);
      expect(await look()).toEqual({ state, sendsTo: SITE });
    });

    it('says where the form sends, also when a field is named action', async () => {
      show(`<form action="https://other.example/in"><input name=action>${BOTH}${SEND}</form>`);
      expect(await look()).toEqual({ state: 'both', sendsTo: 'https://other.example' });
    });

    it('is not the site for any other address', async () => {
      show(`<form>${BOTH}${SEND}</form>`);
      const others = [
        'http://shop.example',
        'https://shop.example:8443',
        'https://www.shop.example',
      ];
      for (const origin of [...others, 'https://shop.example.evil.example']) {
        expect((await look(origin)).state).toBe('moved');
      }
    });
  });

  describe('typing a login', () => {
    it('types it, sends it in the request and not the address, then empties the fields', async () => {
      show(`<form method=get>${BOTH}${SEND}</form>`);
      expect((await fill()).state).toBe('sent');
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toEqual({ method: 'post', email: LOGIN.username, pw: LOGIN.password });
      await shipped({ do: 'clear', origin: SITE, password: LOGIN.password });
      expect(field('#pw')?.value).toBe('');
      expect(field('[name=email]')?.value).toBe('');
    });

    it('is busy while the fields it typed in are greyed out, and not with new ones', async () => {
      show(`<form>${BOTH}${SEND}</form>`);
      expect(await look()).not.toHaveProperty('isBusy');
      await fill();
      const typed = [...document.querySelectorAll('input')];
      for (const input of typed) input.disabled = true;
      expect(await look()).toMatchObject({ state: 'none', isBusy: true });
      document.body.insertAdjacentHTML('beforeend', '<input autocomplete="one-time-code">');
      expect(await look()).toEqual({ state: 'code', sendsTo: SITE });
      document.querySelector('[autocomplete]')?.remove();
      await shipped({ do: 'clear', origin: SITE, password: LOGIN.password });
      expect(typed.map(({ value }) => value)).toEqual(['', '']);
      expect(await look()).not.toHaveProperty('isBusy');
    });

    it('empties a form that the page drew again with the password in it', async () => {
      show(`<form>${BOTH}${SEND}</form>`);
      await fill();
      const again = `<form><input id=again value="${LOGIN.password}"><input id=note value=hi></form>`;
      show(`${again}<div id=host></div>`);
      const shadow = document.querySelector('#host')?.attachShadow({ mode: 'open' });
      if (shadow) shadow.innerHTML = again;
      const empty = () => shipped({ do: 'clear', origin: SITE, password: LOGIN.password });
      expect((await empty()).state).toBe('password');
      expect((await empty()).state).toBe('none');
      for (const root of [document, shadow]) {
        root?.querySelector('form')?.reset();
        const values = [...(root?.querySelectorAll('input') ?? [])].map(({ value }) => value);
        expect(values).toEqual(['', 'hi']);
      }
    });

    it.each([
      ['another site', 'https://other.example', true],
      ['the site, when no password was typed in it', SITE, false],
    ])('touches no field of %s that holds the password', async (_whose, origin, hasTyped) => {
      if (hasTyped) {
        show(`<form>${BOTH}${SEND}</form>`);
        await fill();
      }
      show(`<input type=hidden value=guess><input type=hidden value="${LOGIN.password}">`);
      const before = document.body.innerHTML;
      const touched = vi.fn();
      for (const name of ['input', 'change', 'focusin'])
        document.body.addEventListener(name, touched);
      const set = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
      vi.stubGlobal('origin', origin);
      const { state } = await shipped({ do: 'clear', origin: SITE, password: LOGIN.password });
      expect(state).toBe('none');
      expect(document.body.innerHTML).toBe(before);
      expect(set).not.toHaveBeenCalled();
      expect(touched).not.toHaveBeenCalled();
    });

    it('types nothing when the form now sends to another site', async () => {
      show(`<form action="https://other.example">${BOTH}${SEND}</form>`);
      expect((await fill()).state).toBe('elsewhere');
      expect(field('#pw')?.value).toBe('');
    });

    it('empties it again when typing made the form send to another site', async () => {
      show(`<form>${BOTH}${SEND}</form>`);
      field('#pw')?.addEventListener('input', () => {
        document.querySelector('form')?.setAttribute('action', 'https://other.example');
      });
      expect((await fill()).state).toBe('elsewhere');
      expect(field('#pw')?.value).toBe('');
      expect(sent).toEqual([]);
    });

    it('empties it again when nothing can send it', async () => {
      show(`<form>${BOTH}<button type=submit disabled>Sign in</button></form>`);
      expect((await fill()).state).toBe('stuck');
      expect(field('#pw')?.value).toBe('');
    });

    it('waits for a button that turns on once something was typed', async () => {
      show(`<form>${BOTH}<button type=submit disabled>Sign in</button></form>`);
      setTimeout(() => document.querySelector('button')?.removeAttribute('disabled'), 100);
      expect((await fill()).state).toBe('sent');
      await vi.waitFor(() => expect(sent).toHaveLength(1));
    });
  });

  describe('a new password', () => {
    const TWICE =
      '<input id=pw type=password autocomplete=new-password><input id=again type=password>';
    const NAMED = `<input id=first required><input id=mail type=email required>${TWICE}`;
    const asNew = (ask: 'look' | 'fill', isNew?: boolean) =>
      shipped({ do: ask, origin: SITE, sendsTo: SITE, ...LOGIN, isNew } satisfies FormAsk);

    it.each([
      ['new', true, `<form>${BOTH}${SEND}</form>`],
      ['new', true, `<form><input type=password><input type=password>${SEND}</form>`],
      ['both', false, `<form>${BOTH.replace('id=pw', 'autocomplete=new-password')}${SEND}</form>`],
      ['none', true, `<form><input type=email>${SEND}</form>`],
    ])('is %s where whoever opened the page says %s: %s', async (state, isNew, html) => {
      show(html);
      expect((await asNew('look', isNew)).state).toBe(state);
    });

    it('waits for the rest of the form, but not for what Frink types', async () => {
      show(`<form>${NAMED}<input id=terms type=checkbox required>${SEND}</form>`);
      expect((await asNew('look')).state).toBe('unfinished');
      const name = field('#first');
      if (name) name.value = 'Sam';
      expect((await asNew('fill')).state).toBe('unfinished');
      field('#terms')?.click();
      expect(await asNew('look')).toEqual({ state: 'new', sendsTo: SITE, username: '' });
      expect(field('#pw')?.value).toBe('');
    });

    it.each([
      ['types the name where there is none', '', LOGIN.username],
      ['keeps the name that is there', 'kim@mail.example', 'kim@mail.example'],
    ])('goes into every field for it, and %s', async (_what, before, mail) => {
      show(`<form>${NAMED.replace('required', '')}${SEND}</form>`);
      const mailField = field('#mail');
      if (mailField) mailField.value = before;
      expect(await asNew('look')).toMatchObject({ username: before });
      expect((await asNew('fill')).state).toBe('sent');
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      const { password } = LOGIN;
      expect(sent[0]).toEqual({ method: 'post', first: '', mail, pw: password, again: password });
      await shipped({ do: 'clear', origin: SITE, password });
      expect([field('#pw')?.value, field('#again')?.value]).toEqual(['', '']);
    });

    it('is not sent by the button for those who have one, on a page without a form', async () => {
      show(`${TWICE}<button>Back</button><button>Sign in</button>`.replace('Sign in', 'Join'));
      document.body.insertAdjacentHTML('beforeend', '<button>Sign in</button>');
      const clicked: Array<string | null> = [];
      document.body.onclick = ({ target }) => {
        if (target instanceof HTMLElement) clicked.push(target.textContent);
      };
      expect((await asNew('fill')).state).toBe('sent');
      await vi.waitFor(() => expect(clicked).toEqual(['Join']));
      document.body.onclick = null;
    });
  });

  it('finds the password on a page that says it back, also as part of an address', async () => {
    const echoes = () => shipped({ do: 'echoes', origin: SITE, password: LOGIN.password });
    show('<p>Welcome</p>');
    expect((await echoes()).state).toBe('none');
    show(`<p>Wrong password: ${LOGIN.password}</p>`);
    expect((await echoes()).state).toBe('sent');
    show(`<p>/in?p=${encodeURIComponent(LOGIN.password)}</p>`);
    expect((await echoes()).state).toBe('sent');
    show(`<script type="application/json">{"typed":"${LOGIN.password}"}</script>`);
    expect((await echoes()).state).toBe('sent');
    show(`<input type="hidden" value="${LOGIN.password}">`);
    expect((await echoes()).state).toBe('sent');
  });
});
