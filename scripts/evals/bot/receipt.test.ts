import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CASES } from './cases';
import receipt from './receipt.json';
import {
  casesWith,
  changedPieces,
  hashIn,
  missingProof,
  piecesNamed,
  proveEach,
  type Receipt,
  withProof,
} from './receipt';
import { sentencesIn } from './sentences';
import { readJob } from './told';

const ROOT = resolve(import.meta.dirname, '../../..');
const here = await readJob(ROOT);

const base = new Map([
  ['chat', 'a'],
  ['job', 'b'],
]);
const now = new Map([
  ['chat', 'a'],
  ['job', 'c'],
  ['tool new', 'd'],
]);

it('finds what was changed, added or removed', () => {
  expect(changedPieces(now, base)).toEqual(['job', 'tool new']);
  expect(changedPieces(base, now)).toEqual(['job', 'tool new']);
});

it('asks about a piece that was removed until that was tried', () => {
  const without = new Map([...now].filter(([piece]) => piece !== 'chat'));
  expect(missingProof(without, now, {})).toEqual(['chat']);
  const tried = withProof({}, without, new Map([['chat', { shownBy: 'x' }]]));
  expect(missingProof(without, now, tried)).toEqual([]);
});

describe('missingProof', () => {
  it.each<[string, Receipt, string[]]>([
    ['nothing was tried', {}, ['job', 'tool new']],
    [
      'an older text was tried',
      { job: { hash: hashIn(base, 'job'), shownBy: 'x' } },
      ['job', 'tool new'],
    ],
    ['one is as it was tried', { job: { hash: hashIn(now, 'job'), shownBy: 'x' } }, ['tool new']],
    [
      'another piece was never tried as it is',
      { chat: { hash: 'z', reason: 'x' } },
      ['job', 'tool new'],
    ],
  ])('when %s', (_, tried, missing) => {
    expect(missingProof(now, base, tried)).toEqual(missing);
  });
});

describe('the sentences of a file', () => {
  const SLEEP = 'You are asleep once this reply ends.';
  const DONE = 'That is done now, as you asked.';

  it('reads texts of a few words, with a mark for what is filled in, but no log and no SQL', () => {
    const source = [
      'log.info("could not read what waits here");',
      'db.run(sql`select a from b where c`);',
      "if (!on) throw new Refusal('Only the owner can turn this off.');",
      'return `You still finish ${jobs.join(" and ")}\\nbefore you sleep.` + "Set.";',
    ].join('\n');
    expect(sentencesIn(source)).toEqual([
      'Only the owner can turn this off.',
      'You still finish {} before you sleep.Set.',
    ]);
  });

  it('does not count a sentence that only moved to another file', () => {
    const before = new Map([['text a.ts', `${SLEEP}\n${DONE}`]]);
    const split = new Map([
      ['text a.ts', SLEEP],
      ['text b.ts', DONE],
    ]);
    expect(changedPieces(split, before)).toEqual([]);
  });

  it('counts a sentence that left the prompt for what a tool answers', () => {
    const before = new Map([['chat', SLEEP]]);
    const after = new Map([
      ['chat', ''],
      ['text a.ts', SLEEP],
    ]);
    expect(changedPieces(after, before)).toEqual(['chat', 'text a.ts']);
  });

  it('reads a text put together from parts as one, so that a change to a short part counts', () => {
    const told = (part: string) =>
      sentencesIn(
        `say('You will never see it. ' + ('${part} ' + name) + (on ? ' It is on now, as you asked.' : ''));`,
      );
    expect(told('Wait for')).toEqual([
      'You will never see it. Wait for {}{}',
      ' It is on now, as you asked.',
    ]);
    expect(told('Never wait for')).not.toEqual(told('Wait for'));
  });
});

describe('casesWith', () => {
  const STILL = 'You still finish {} before you sleep.';
  const OLD = 'You are asleep once this reply ends.';
  const said = new Map([['sleeps', 'You still finish the post before you sleep.']]);
  const before = new Map([['sleeps', OLD]]);
  const cases = ['sleeps', 'other'];

  it('finds the case that had each changed sentence, whatever was filled in', () => {
    expect(casesWith({ added: [STILL], gone: [OLD] }, cases, said, before)).toEqual(['sleeps']);
  });

  it('finds none while one changed sentence was in no case', () => {
    const waits = 'You wait a while before an answer.';
    expect(casesWith({ added: [STILL, waits], gone: [] }, cases, said, before)).toEqual([]);
    const both = new Map([...said, ['other', waits]]);
    expect(casesWith({ added: [STILL, waits], gone: [] }, cases, both, before)).toEqual(cases);
  });

  it('takes the same words in another order as another sentence', () => {
    const mixed = new Map([['sleeps', ' before you sleep. You still finish ']]);
    expect(casesWith({ added: [STILL], gone: [] }, cases, mixed, before)).toEqual([]);
  });
});

describe('piecesNamed', () => {
  it('takes the only one, or those that are named', () => {
    expect(piecesNamed(['chat'])).toEqual(['chat']);
    expect(piecesNamed(['chat', 'text a.ts'], ['text a.ts'])).toEqual(['text a.ts']);
  });

  it('refuses one reason for several that are not named, and a name that waits for nothing', () => {
    expect(() => piecesNamed(['chat', 'text a.ts'])).toThrow('--only "text a.ts"');
    expect(() => piecesNamed(['chat'], ['job'])).toThrow('job');
  });
});

describe('proveEach', () => {
  const prove = (verdict: 'ok' | 'better', hadText: boolean, reason?: string) =>
    proveEach(
      ['chat', 'text a.ts'],
      new Map([['a', verdict]]),
      (_, cases) => (hadText ? cases : []),
      reason,
    );

  it('names the cases that got better', () => {
    expect(prove('better', true)).toEqual(
      new Map([
        ['chat', { shownBy: 'a' }],
        ['text a.ts', { shownBy: 'a' }],
      ]),
    );
  });

  it('takes no case as proof of an answer it never had', () => {
    expect(prove('better', false)).toEqual({ refused: expect.stringContaining('text a.ts') });
    expect(prove('better', false, 'why')).toEqual(
      new Map<string, object>([
        ['chat', { shownBy: 'a' }],
        ['text a.ts', { reason: 'why' }],
      ]),
    );
  });

  it('asks for a reason when no case got better', () => {
    expect(prove('ok', true)).toHaveProperty('refused');
    expect(prove('ok', true, 'why')).toHaveProperty('size', 2);
  });

  it.each(['worse', 'fails', 'not measured'] as const)(
    'proves nothing when a case is %s',
    (bad) => {
      const verdicts = new Map([['a', 'better'] as const, ['b', bad] as const]);
      const proofs = proveEach(['chat'], verdicts, () => [], 'a typo');
      expect(proofs).toEqual({ refused: expect.stringContaining('b') });
    },
  );

  it('does not hold a case against a change that failed before it', () => {
    const verdicts = new Map([['a', 'better'] as const, ['b', 'failed before'] as const]);
    expect(proveEach(['chat'], verdicts, () => [])).toEqual(new Map([['chat', { shownBy: 'a' }]]));
  });
});

it('keeps the other entries, in the order of their names', () => {
  const before: Receipt = {
    'tool old': { hash: 'e', reason: 'r' },
    job: { hash: 'b', shownBy: 'x' },
  };
  const after = withProof(before, now, new Map([['job', { shownBy: 'y' }]]));
  expect(Object.entries(after)).toEqual([
    ['job', { hash: hashIn(now, 'job'), shownBy: 'y' }],
    ['tool old', { hash: 'e', reason: 'r' }],
  ]);
});

it('names only cases that are still there', () => {
  const entries: Receipt = receipt;
  const named = Object.values(entries).flatMap((each) =>
    'shownBy' in each ? each.shownBy.split(', ') : [],
  );
  expect(Object.keys(CASES)).toEqual(expect.arrayContaining(named));
});

it('reads the same job messages in another time zone, each time', async () => {
  vi.stubEnv('TZ', 'Asia/Tokyo');
  const there = await readJob(ROOT);
  vi.unstubAllEnvs();
  expect(there.kinds).toEqual(here.kinds);
});
