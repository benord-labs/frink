import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import {
  SMALL_CALL_USES,
  type SmallCalls,
  type SmallCallUse,
} from '../../../../shared/types/usage-history';
import { captureMainException } from '../../sentry/init';
import { dayKey } from './aggregate';

const SHOWN_MS = 30 * 24 * 60 * 60 * 1000;

const callSchema = z.object({ at: z.number(), use: z.enum(SMALL_CALL_USES), usd: z.number() });
type Call = z.infer<typeof callSchema>;

/** Injection seams for tests; production keeps the defaults. */
export const smallCallsDeps = {
  path: (): string => join(app.getPath('userData'), 'small-claude-calls.jsonl'),
  now: (): number => Date.now(),
};

/** Keeps what one call cost, never what it said. A line each, so calls that end together all
 * count. The line break comes first, to end a line that a crash cut short. */
export async function recordSmallCall(use: SmallCallUse, usd: number): Promise<void> {
  const call: Call = { at: smallCallsDeps.now(), use, usd };
  try {
    await appendFile(smallCallsDeps.path(), `\n${JSON.stringify(call)}`);
  } catch (error) {
    captureMainException(error, { surface: 'small-calls-record' });
  }
}

/** The call on a line. A crash can cut one short, and losing that one is no error to report. */
function callOn(line: string): Call[] {
  try {
    return [callSchema.parse(JSON.parse(line))];
  } catch {
    return [];
  }
}

async function readCalls(): Promise<Call[]> {
  try {
    return (await readFile(smallCallsDeps.path(), 'utf8')).split('\n').flatMap(callOn);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    captureMainException(error, { surface: 'small-calls-read' });
    throw error;
  }
}

const dollars = (calls: Call[]): number => calls.reduce((sum, { usd }) => sum + usd, 0);

/** What those calls came to, the dearest use first. */
export async function getSmallCalls(): Promise<SmallCalls> {
  const now = smallCallsDeps.now();
  const today = dayKey(new Date(now));
  const calls = (await readCalls()).filter(({ at }) => now - at < SHOWN_MS);
  const uses = SMALL_CALL_USES.flatMap((use) => {
    const own = calls.filter((call) => call.use === use);
    return own.length > 0 ? [{ use, calls: own.length, usd: dollars(own) }] : [];
  });
  return {
    uses: uses.sort((a, b) => b.usd - a.usd),
    calls: calls.length,
    usd: dollars(calls),
    todayUsd: dollars(calls.filter(({ at }) => dayKey(new Date(at)) === today)),
  };
}
