// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { replayWire } from '../fixtures';
import { BrowserCdp } from '../cdp-session';
import { liftGuard, runGuarded } from './script-guard';

const sent = vi.fn();
const onUsed = vi.fn();

/** Runs a script on this page as the browser would, with the guard around it. */
async function guarded(
  script: () => void,
  asksShort = true,
  isApproved = false,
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
  const { outcome, held } = await runGuarded(cdp, 'main', run, {
    asksShort,
    isApproved,
    onUsed,
  });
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
  onUsed.mockClear();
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

describe('a script that leaves the rest to a timer', () => {
  const html = '<textarea id=m></textarea><button id=send>Go</button>';
  const write = () => {
    box().value = 'Could we do Friday?';
  };
  /** What the page would report as an error of its own. */
  const quietly = (run: () => void) => () => {
    try {
      run();
    } catch {}
  };

  it.each<[string, () => void]>([
    [
      'writes and presses later',
      () =>
        setTimeout(
          quietly(() => {
            write();
            press();
          }),
          500,
        ),
    ],
    [
      'presses after the wait is over',
      () => {
        write();
        setTimeout(quietly(press), 4_000);
      },
    ],
    [
      'goes from one timer to the next',
      () =>
        setTimeout(() => {
          write();
          setTimeout(quietly(press), 5_000);
        }, 500),
    ],
  ])('is stopped when it %s', async (_how, script) => {
    const own = HTMLElement.prototype.click;
    page(html);
    const running = guarded(script);
    await vi.advanceTimersByTimeAsync(10_000);
    await running;
    expect(sent).not.toHaveBeenCalled();
    expect(HTMLElement.prototype.click).toBe(own);
  });

  it('leaves the functions of the page alone when a second script starts meanwhile', async () => {
    const own = HTMLElement.prototype.click;
    page(html);
    await guarded(() => void setTimeout(() => {}, 500));
    const second = guarded(() => {
      write();
      setTimeout(() => {}, 2_000);
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await second;
    expect(HTMLElement.prototype.click).toBe(own);
  });
});

describe('a real press right after a script', () => {
  it('is answered by the page, which may submit its form by itself', async () => {
    page('<textarea id=m></textarea><button id=send>Go</button>');
    await guarded(() => {
      box().value = 'Friday?';
    });
    expect(press).toThrow('has not seen');
    const cdp = new BrowserCdp(replayWire([]).wire);
    vi.spyOn(cdp, 'send').mockImplementation(async (_method, params) =>
      // oxlint-disable-next-line no-eval -- as above
      window.eval(String(params?.expression)),
    );
    await liftGuard(cdp);
    press();
    expect(sent).toHaveBeenCalledExactlyOnceWith('Friday?');
  });
});

describe('a script beside a message the owner said yes to', () => {
  const approved = (script: () => void) => guarded(script, true, true);
  beforeEach(() => {
    page('<input id=to value=Ada><textarea id=m>Friday?</textarea><button id=send>Go</button>');
  });

  it('presses, which uses the yes', async () => {
    expect(await approved(press)).toEqual({ held: false, threw: false });
    expect(sent).toHaveBeenCalledExactlyOnceWith('Friday?');
    expect(onUsed).toHaveBeenCalledOnce();
  });

  it('leaves the yes alone when it presses nothing', async () => {
    await approved(() => {
      document.body.dataset.checked = 'yes';
    });
    expect(onUsed).not.toHaveBeenCalled();
  });

  it.each(['#m', '#to'])('is stopped when it changes %s first', async (field) => {
    const result = await approved(() => {
      document.querySelector<HTMLInputElement>(field)!.value = 'Bob';
      press();
    });
    expect(result).toEqual({ held: true, threw: true });
    expect(sent).not.toHaveBeenCalled();
    expect(onUsed).not.toHaveBeenCalled();
  });

  it('counts a press from a timer, and stops one after the answer was given', async () => {
    const soon = approved(() => void setTimeout(press, 500));
    await vi.advanceTimersByTimeAsync(1_000);
    await soon;
    expect(sent).toHaveBeenCalledOnce();
    expect(onUsed).toHaveBeenCalledOnce();
    let error = '';
    const late = approved(() => {
      setTimeout(() => {
        try {
          press();
        } catch (stopped) {
          error = String(stopped);
        }
      }, 9_000);
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await late;
    expect(error).toContain('has not seen');
    expect(sent).toHaveBeenCalledOnce();
    expect(onUsed).toHaveBeenCalledOnce();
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
