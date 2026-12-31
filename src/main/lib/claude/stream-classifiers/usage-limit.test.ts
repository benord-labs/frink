import { describe, expect, it } from 'vitest';
import {
  extractTrailingUsageLimitText,
  isUsageLimitText,
  usageLimitResultChunks,
} from './usage-limit';

const LIMIT_TEXT = "You've hit your limit · resets 2:20pm (Europe/London)";

/** Claude's wording since it names the limit: from real stops and from its program. */
const NAMED_LIMITS = [
  "You've hit your 5-hour limit · resets 1:30pm (Europe/London)",
  "You've hit your weekly limit · resets Jan 2, 2027 at 6am (Europe/London)",
  "You've hit your session limit · resets 3am (Europe/London)",
  "You've hit your monthly spend limit",
  "You've hit your monthly spend limit · /usage-credits to raise it",
  "You've hit your monthly spend limit. See Usage in Settings or switch models to continue this chat.",
  "You've reached your Fable limit for this week. Switch models?",
  "You've reached your Fable limit. Switch to another model, or manage usage credits in Settings",
  "You've hit your Opus 5.6 limit · resets 3am (Europe/London)",
  "You've hit your channel's monthly spend limit.",
  // A name Claude may bring later.
  "You've hit your Quartet limit · resets 3am (Europe/London)",
];

describe('isUsageLimitText', () => {
  it.each(NAMED_LIMITS)('matches the limit Claude names: %s', (text) => {
    expect(isUsageLimitText(text)).toBe(true);
    expect(isUsageLimitText(`Claude Code returned an error result: ${text}`)).toBe(true);
    expect(extractTrailingUsageLimitText([{ type: 'text', text }])).toBe(text);
    expect(usageLimitResultChunks({ type: 'result', result: text })).toHaveLength(1);
  });

  it.each([
    ['chat-surface limit message', LIMIT_TEXT],
    ['SDK error-result wrapper', `Claude Code returned an error result: ${LIMIT_TEXT}`],
    ['usage limit reached (legacy CLI shape)', 'Claude AI usage limit reached|1718000000'],
    ['claude code usage limit toast copy', "You've hit the Claude Code usage limit."],
    ['timed-window variant (limit reached + resets)', '5-hour limit reached ∙ resets 3am'],
    ['typographic apostrophe (U+2019)', 'You’ve hit your limit · resets 2:20pm (Europe/London)'],
  ])('matches %s', (_label, text) => {
    expect(isUsageLimitText(text)).toBe(true);
  });

  it.each([
    ['generic rate limit', 'rate limit exceeded'],
    ['the end of fast mode, after which the chat goes on', "You've hit your fast limit"],
    ['a limit of something else', "You've hit your rate limit on the payments API. Wait a minute."],
    [
      'advice about a limit',
      "You've reached your daily limit of 100 requests, so I stopped there.",
    ],
    [
      'advice about a limit without a name',
      "You've reached your limit of 3 retries, so I stopped there.",
    ],
    ['an agent that waits by itself', "You've hit your rate limit · I will wait and try again."],
    ['another service', "You've hit your rate limit. Switch to another model and try again."],
    [
      'another service, by the week',
      "You've hit your rate limit for this week on the payments API.",
    ],
    [
      'another service, for a reason',
      "You've hit your rate limit · your payment key was rejected.",
    ],
    ['a known name for something else', "You've hit your usage limit on the payments API."],
    ['fast mode of one model', "You've hit your Opus fast limit · resets 3am (Europe/London)"],
    ['resume failure', 'Session not found'],
    ['empty string', ''],
  ])('rejects %s', (_label, text) => {
    expect(isUsageLimitText(text)).toBe(false);
  });

  it('rejects long prose that quotes a limit phrase (length guard)', () => {
    const prose = `${'Summary of the work performed. '.repeat(20)}The toast says "usage limit reached" when the quota is exhausted.`;
    expect(prose.length).toBeGreaterThan(300);
    expect(isUsageLimitText(prose)).toBe(false);
  });
});

describe('extractTrailingUsageLimitText', () => {
  it.each([
    [
      'limit text as the final text part',
      [
        { type: 'text', text: 'Working on the fix…' },
        { type: 'text', text: LIMIT_TEXT },
      ],
      LIMIT_TEXT,
    ],
    [
      'trailing step-start and reasoning parts skipped',
      [
        { type: 'text', text: LIMIT_TEXT },
        { type: 'reasoning', text: 'thinking' },
        { type: 'step-start' },
      ],
      LIMIT_TEXT,
    ],
    [
      'timed-window variant',
      [{ type: 'text', text: '5-hour limit reached ∙ resets 3am' }],
      '5-hour limit reached ∙ resets 3am',
    ],
    [
      'typographic apostrophe (U+2019)',
      [{ type: 'text', text: 'You’ve hit your limit · resets 2:20pm (Europe/London)' }],
      'You’ve hit your limit · resets 2:20pm (Europe/London)',
    ],
    [
      'limit phrase only in an EARLIER part',
      [
        { type: 'text', text: LIMIT_TEXT },
        { type: 'text', text: 'Continuing after the quoted message above.' },
      ],
      null,
    ],
    [
      'final part is a tool part',
      [
        { type: 'text', text: LIMIT_TEXT },
        { type: 'tool-Bash', text: undefined },
      ],
      null,
    ],
    [
      // Consecutive text deltas merge into one part — a mid-sentence quote must not match.
      'final part merely QUOTES the limit phrase mid-sentence',
      [{ type: 'text', text: `The toast text is "${LIMIT_TEXT}". Continuing now.` }],
      null,
    ],
    ['normal completion', [{ type: 'text', text: 'All done!' }], null],
    ['empty parts', [], null],
  ])('%s', (_label, parts, expected) => {
    expect(extractTrailingUsageLimitText(parts)).toBe(expected);
  });
});

describe('usageLimitResultChunks', () => {
  it("carries the reset, and says when one model's own window set it", () => {
    const result = { type: 'result' as const, result: LIMIT_TEXT };
    const debugInfo = (perModel: boolean) =>
      usageLimitResultChunks(result, { resetsAt: 9_000, perModel }).map((chunk) =>
        chunk.type === 'error' ? chunk.debugInfo : null,
      );
    expect(debugInfo(true)).toEqual([
      { category: 'RATE_LIMIT_SDK', resetsAt: 9_000, perModel: true },
    ]);
    expect(debugInfo(false)).toEqual([{ category: 'RATE_LIMIT_SDK', resetsAt: 9_000 }]);
  });
});
