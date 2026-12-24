import { describe, expect, it } from 'vitest';
import type { LimitWait, RestartCut } from '../../types/limit-wait';
import { formatCarryOnTime, limitWaitCopy, retriedTranscript } from './index';

const NOW = new Date(2026, 11, 19, 10, 0).getTime();
const at = (days: number, hours: number, minutes = 0) =>
  new Date(2026, 11, 19 + days, hours, minutes).getTime();
const clock = (time: number) =>
  new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

describe('formatCarryOnTime', () => {
  it('names today, tomorrow, a weekday within the week, then the date', () => {
    expect(formatCarryOnTime(at(0, 15, 5), NOW)).toBe(`at ${clock(at(0, 15, 5))}`);
    expect(formatCarryOnTime(at(1, 9), NOW)).toBe(`tomorrow at ${clock(at(1, 9))}`);
    const weekday = new Date(at(3, 9)).toLocaleDateString([], { weekday: 'long' });
    expect(formatCarryOnTime(at(3, 9), NOW)).toBe(`on ${weekday} at ${clock(at(3, 9))}`);
    const date = new Date(at(9, 9)).toLocaleDateString([], { day: 'numeric', month: 'long' });
    expect(formatCarryOnTime(at(9, 9), NOW)).toBe(`on ${date} at ${clock(at(9, 9))}`);
  });
});

describe('limitWaitCopy', () => {
  const wait = (state: LimitWait['state'], extra: Partial<LimitWait> = {}) => ({
    provider: 'codex' as const,
    state,
    restart: null,
    resetsAt: at(0, 15),
    resumeAt: null,
    keepsAwake: false,
    ...extra,
  });
  const when = `at ${clock(at(0, 15, 1))}`;

  it.each([
    [
      wait('waiting', { resumeAt: at(0, 15, 1), keepsAwake: true }),
      false,
      `OpenAI usage limit reached. Carries on by itself ${when}.`,
      'Frink keeps your computer awake until then.',
    ],
    [
      wait('waiting', { resumeAt: at(0, 15, 1) }),
      true,
      `OpenAI usage limit reached. Carries on by itself ${when}.`,
      "If Frink is closed or your Mac is asleep then, it carries on once it's back, unless that is over a day later.",
    ],
    [wait('waiting', { resumeAt: at(0, 9) }), true, 'Carrying on now…', null],
    [wait('off'), true, `OpenAI usage limit reached. It resets at ${clock(at(0, 15))}.`, null],
    [wait('off', { resetsAt: at(0, 9) }), true, 'Your OpenAI usage limit has reset.', null],
    [
      wait('unknown', { resetsAt: null }),
      true,
      "OpenAI usage limit reached. Frink couldn't tell when it resets, so it won't carry on by itself.",
      null,
    ],
    [
      wait('stopped'),
      true,
      'Still at the OpenAI usage limit after 3 tries, so Frink stopped carrying on by itself.',
      null,
    ],
  ])('%#: says what happened and what happens next', (input, isMac, line, detail) => {
    expect(limitWaitCopy(input, NOW, isMac)).toEqual({ line, detail });
  });

  const cut = (changed: Partial<RestartCut>, extra: Partial<LimitWait> = {}) => ({
    resetsAt: null,
    restart: { midTurn: false, asking: false, background: [], ...changed },
    ...extra,
  });
  const lost = ['Command “npm test”', 'Agent “fix the docs”', 'Workflow “review”', 'Monitor'].map(
    (name) => ({ name, id: 'x' }),
  );
  const soon = { resumeAt: NOW + 55_000 };

  it.each([
    [
      wait('waiting', cut({ midTurn: true }, soon)),
      'Frink closed while this was working. It carries on by itself in about a minute.',
      null,
    ],
    [
      wait('waiting', cut({ background: lost.slice(0, 2) }, soon)),
      'Frink closed while this was waiting for background work, which stopped. It carries on by itself in about a minute.',
      'Stopped: Command “npm test”, Agent “fix the docs”.',
    ],
    // The login reached its limit meanwhile, so the chat waits for that reset.
    [
      wait('waiting', cut({ midTurn: true }, { resumeAt: at(0, 15, 1) })),
      `Frink closed while this was working. It carries on by itself ${when}.`,
      null,
    ],
    [
      wait('off', cut({ midTurn: true, background: lost })),
      'Frink closed while this was working.',
      'Stopped: Command “npm test”, Agent “fix the docs”, Workflow “review” and 1 more.',
    ],
    [
      wait('off', cut({ midTurn: true, asking: true })),
      'Frink closed before you answered this question. Press Continue and it asks again.',
      null,
    ],
    [
      wait('stopped', cut({ midTurn: true })),
      "Frink closed while this was working. Carrying on didn't work after 3 tries, so Frink stopped trying.",
      null,
    ],
  ])('%#: says what Frink closing cut off, never a usage limit', (input, line, detail) => {
    expect(limitWaitCopy(input, NOW, true)).toEqual({ line, detail });
  });

  it('says nothing for a chat moved to another login: its transcript shows the limit', () => {
    expect(limitWaitCopy(wait('moved'), NOW, true)).toBeNull();
  });
});

describe('retriedTranscript', () => {
  it("clears an earlier carried-on note when a person's click re-sends the prompt", () => {
    const messages = [{ id: 'p', metadata: { limitCarryOn: { at: 1 }, kept: true } }, { id: 'a' }];
    const retried = retriedTranscript(messages, { promptId: 'p', dropMessageId: 'a', at: null });
    expect(retried).toEqual([{ id: 'p', metadata: { kept: true } }]);
  });
});
