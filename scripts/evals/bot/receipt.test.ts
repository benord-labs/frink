import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CASES } from './cases';
import receipt from './receipt.json';
import { changedPieces, missingProof, proofOf, type Receipt, withProof } from './receipt';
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
  const tried = withProof({}, ['chat'], without, { shownBy: 'x' });
  expect(missingProof(without, now, tried)).toEqual([]);
});

describe('missingProof', () => {
  it.each<[string, Receipt, string[]]>([
    ['nothing was tried', {}, ['job', 'tool new']],
    ['an older text was tried', { job: { hash: 'b', shownBy: 'x' } }, ['job', 'tool new']],
    ['one is as it was tried', { job: { hash: 'c', shownBy: 'x' } }, ['tool new']],
    [
      'another piece was never tried as it is',
      { chat: { hash: 'z', reason: 'x' } },
      ['job', 'tool new'],
    ],
  ])('when %s', (_, tried, missing) => {
    expect(missingProof(now, base, tried)).toEqual(missing);
  });
});

describe('proofOf', () => {
  it('names the cases that got better', () => {
    const verdicts = new Map([['a', 'better'] as const, ['b', 'ok'] as const]);
    expect(proofOf(verdicts)).toEqual({ shownBy: 'a' });
  });

  it.each(['worse', 'fails', 'not measured'] as const)(
    'proves nothing when a case is %s',
    (bad) => {
      const verdicts = new Map([['a', 'better'] as const, ['b', bad] as const]);
      expect(proofOf(verdicts, 'a typo')).toEqual({ refused: expect.stringContaining('b') });
    },
  );

  it('does not hold a case against a change that failed before it', () => {
    const verdicts = new Map([['a', 'better'] as const, ['b', 'failed before'] as const]);
    expect(proofOf(verdicts)).toEqual({ shownBy: 'a' });
  });

  it('asks for a reason when no case got better', () => {
    const verdicts = new Map([['a', 'ok'] as const]);
    expect(proofOf(verdicts)).toHaveProperty('refused');
    expect(proofOf(verdicts, 'only shorter')).toEqual({ reason: 'only shorter' });
  });
});

it('keeps the other entries, in the order of their names', () => {
  const before: Receipt = {
    'tool old': { hash: 'e', reason: 'r' },
    job: { hash: 'b', shownBy: 'x' },
  };
  const after = withProof(before, ['job'], now, { shownBy: 'y' });
  expect(Object.entries(after)).toEqual([
    ['job', { hash: 'c', shownBy: 'y' }],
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
