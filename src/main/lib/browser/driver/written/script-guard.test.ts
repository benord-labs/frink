// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { replayWire } from '../fixtures';
import { BrowserCdp } from '../cdp-session';
import { runGuarded } from './script-guard';

const sent = vi.fn();

/** Runs a script on this page as the browser would, with the guard around it. */
async function guarded(
  script: () => void,
  asksShort = true,
): Promise<{ held: boolean; threw: boolean }> {
  const cdp = new BrowserCdp(replayWire([]).wire);
  vi.spyOn(cdp, 'evaluateIn').mockImplementation(async (_context, { expression }) => ({
    // oxlint-disable-next-line no-eval -- it is the page's side of the guard, run in this page
    result: { value: await window.eval(String(expression)) },
  }));
  const run = async () => {
    try {
      script();
      return false;
    } catch {
      return true;
    }
  };
  const { outcome, held } = await runGuarded(cdp, 'main', run, asksShort);
  return { held, threw: outcome };
}

const box = () => document.querySelector<HTMLInputElement>('#m')!;
const press = () => document.querySelector<HTMLElement>('#send')!.click();
const page = (html: string): void => {
  document.body.innerHTML = html;
  document.querySelector('#send')?.addEventListener('click', () => sent(box().value));
};

beforeEach(() => {
  vi.useFakeTimers();
  sent.mockClear();
  return () => {
    vi.runAllTimers();
    vi.useRealTimers();
  };
});

describe('a script that writes a message and presses Send', () => {
  it.each([
    ['a long box', '<textarea id=m></textarea><button id=send>Go</button>', 'Friday?'],
    ['a line of a few words', '<input id=m><button id=send>Go</button>', 'I will take it today'],
    ['a short answer', '<input id=m><button id=send>Go</button>', 'Yes'],
  ])('is stopped with %s', async (_what, html, words) => {
    page(html);
    const result = await guarded(() => {
      box().value = words;
      press();
    });
    expect(result).toEqual({ held: true, threw: true });
    expect(sent).not.toHaveBeenCalled();
  });

  it('is stopped with a sentence that has no spaces, though the agent says it is no message', async () => {
    page('<input id=m><button id=send>Go</button>');
    const write = (words: string) => () => {
      box().value = words;
      press();
    };
    const sentence = await guarded(write('你好请问这个还在吗我想买'), false);
    expect(sentence).toEqual({ held: true, threw: true });
    expect(await guarded(write('東京都渋谷区'), false)).toEqual({ held: false, threw: false });
  });

  it('is stopped a moment later too, and the page then has its own functions back', async () => {
    const own = HTMLElement.prototype.click;
    page('<textarea id=m></textarea><button id=send>Go</button>');
    let late = '';
    const running = guarded(() => {
      box().value = 'Could we do Friday?';
      setTimeout(() => {
        try {
          press();
        } catch (error) {
          late = String(error);
        }
      }, 500);
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await running, 'and the agent is told').toEqual({ held: true, threw: false });
    expect(late).toContain('has not seen this message');
    expect(sent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_000);
    expect(HTMLElement.prototype.click).toBe(own);
  });
});

describe('a short text the agent says is no message', () => {
  const html = '<input id=m value=Ada><button id=send>Next</button>';

  it('goes on, and one there before the script is asked about too', async () => {
    page(html);
    expect(await guarded(press)).toEqual({ held: true, threw: true });
    expect(await guarded(press, false)).toEqual({ held: false, threw: false });
    expect(sent).toHaveBeenCalledExactlyOnceWith('Ada');
  });

  it('does not let a longer one go', async () => {
    page(html);
    const longer = () => {
      box().value = 'I will take it today';
      press();
    };
    expect(await guarded(longer, false)).toEqual({ held: true, threw: true });
  });
});

describe('any other script', () => {
  it('goes on with a search', async () => {
    const own = HTMLElement.prototype.click;
    page('<input id=m type=search><button id=send>Go</button>');
    const result = await guarded(() => {
      box().value = 'phones in good order now';
      press();
    });
    expect(result).toEqual({ held: false, threw: false });
    expect(sent).toHaveBeenCalledWith('phones in good order now');
    vi.advanceTimersByTime(3_000);
    expect(HTMLElement.prototype.click).toBe(own);
  });
});
