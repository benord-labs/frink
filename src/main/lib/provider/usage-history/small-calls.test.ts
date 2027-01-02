import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getSmallCalls, recordSmallCall, smallCallsDeps } from './small-calls';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOON = new Date(2026, 8, 23, 12).getTime();
const real = { ...smallCallsDeps };
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'small-calls-'));
  smallCallsDeps.path = () => join(root, 'calls.jsonl');
  smallCallsDeps.now = () => NOON;
});

afterEach(() => {
  Object.assign(smallCallsDeps, real);
  rmSync(root, { recursive: true, force: true });
});

it('has nothing to show before the first call', async () => {
  expect(await getSmallCalls()).toEqual({ uses: [], calls: 0, usd: 0, todayUsd: 0 });
});

it('counts every call of calls that end together, the dearest use first', async () => {
  await Promise.all([
    recordSmallCall('names', 0.25),
    recordSmallCall('bot', 0.5),
    recordSmallCall('bot', 0.5),
  ]);

  expect(await getSmallCalls()).toEqual({
    uses: [
      { use: 'bot', calls: 2, usd: 1 },
      { use: 'names', calls: 1, usd: 0.25 },
    ],
    calls: 3,
    usd: 1.25,
    todayUsd: 1.25,
  });
});

it('leaves out what is older than 30 days, and keeps today apart', async () => {
  for (const daysAgo of [31, 1, 0]) {
    smallCallsDeps.now = () => NOON - daysAgo * DAY_MS;
    await recordSmallCall('recap', 0.5);
  }

  expect(await getSmallCalls()).toMatchObject({ calls: 2, usd: 1, todayUsd: 0.5 });
});

it('still counts the rest after a line cut short', async () => {
  appendFileSync(smallCallsDeps.path(), '\n{"at":17');
  await recordSmallCall('route', 0.5);

  expect(await getSmallCalls()).toMatchObject({ calls: 1, usd: 0.5 });
});
