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
  Reflect.deleteProperty(globalThis, 'filled');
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
      ['new', `<form><input type=password><input type=password>${SEND}</form>`],
      ['new', `<form><input type=password autocomplete=new-password>${SEND}</form>`],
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
      await shipped({ do: 'clear', origin: SITE });
      expect(field('#pw')?.value).toBe('');
      expect(field('[name=email]')?.value).toBe('');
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
