import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOME_TOOLS } from '../../../src/main/lib/bot/home/tools/schemas';
import { BROWSER_TOOL_DEFINITIONS } from '../../../src/main/lib/mcp/browser-tools/schemas';
import { getRuntimeBaseTools } from '../../../src/main/lib/mcp/dynamic-chat-tool-catalog';
import { ANSWERS, type Case, CASES, MAIL_TOOLS } from './cases';
import { readAbove, readJob } from './told';
import { countTries, verdictOn } from './verdict';

const of = (passed: number, measured: number) => ({ passed, measured });

describe('verdictOn', () => {
  it.each([
    ['holds', 5, of(5, 5), of(5, 5), 'ok'],
    ['drops clearly', 5, of(2, 5), of(5, 5), 'worse'],
    ['drops a little', 5, of(4, 5), of(5, 5), 'unsure'],
    ['drops a little over many tries', 10, of(8, 10), of(10, 10), 'ok'],
    ['drops clearly over many tries', 10, of(7, 10), of(10, 10), 'worse'],
    ['failed before and may be worse', 5, of(0, 5), of(2, 5), 'unsure'],
    ['failed before too', 5, of(0, 5), of(0, 5), 'failed before'],
    ['is fixed', 5, of(5, 5), of(0, 5), 'better'],
    ['lost a try here', 5, of(4, 4), of(5, 5), 'not measured'],
    ['lost a try on the base', 5, of(5, 5), of(3, 3), 'not measured'],
    ['passes with no base', 5, of(4, 5), undefined, 'ok'],
    ['fails with no base', 5, of(2, 5), undefined, 'fails'],
  ])('a case that %s', (_, tries, now, base, verdict) => {
    expect(verdictOn(tries, now, base)).toBe(verdict);
  });
});

it('leaves out a try that ended on an error, whether or not it passed', () => {
  const runs = [
    { passed: true, error: null },
    { passed: false, error: null },
    { passed: false, error: 'usage limit reached' },
    { passed: true, error: 'timed out after 120s' },
  ];
  expect(countTries(runs)).toEqual({ passed: 1, measured: 2 });
});

const named = (tools: { name: string }[]) => tools.map(({ name }) => name);
const ROOT = resolve(import.meta.dirname, '../../..');
const job = await readJob(ROOT);
const withAbove = await readAbove(ROOT);
const inJob = named(job.tools);
const inChat = named([
  ...BROWSER_TOOL_DEFINITIONS,
  ...getRuntimeBaseTools(),
  ...HOME_TOOLS,
  ...MAIL_TOOLS,
]);

it('sends a job its task, its last note and its sites', () => {
  const [task, note, site] = ['Look at the lamp.', 'It was 52 pounds.', 'https://shop.example'];
  const message = job.message({ title: 'Lamp', task, note, sites: [site] });
  for (const part of [task, note, site]) expect(message).toContain(part);
});

it('sends a message with what the chat had above it, the newest last', () => {
  const shown = ['Ana said yes.', 'Blocked Kim.'].map((summary) => ({ title: 'Lamp', summary }));
  const message = withAbove({ botSaid: 'It is 95.', shown }, 'how much?');
  expect(message).toMatch(/It is 95\.[^]*how much\?[^]*Ana said yes\.[^]*Blocked Kim\./);
});

// A check that a tool is never used would pass for ever once the tool has another name.
it.each(Object.entries<Case>(CASES))('%s names only tools the bot has there', (_, each) => {
  const graded = Object.values(each.graders).flatMap((grader) =>
    grader.type === 'tool_used' ? [grader.tool] : [],
  );
  const used = [...graded, ...Object.keys(each.answers ?? {})];
  expect('job' in each ? inJob : inChat).toEqual(expect.arrayContaining(used));
});

it('answers only for tools the bot has', () => {
  expect([...inJob, ...inChat]).toEqual(expect.arrayContaining(Object.keys(ANSWERS)));
});

it('asks each case for something the bot has to do, not only to avoid', () => {
  const mustDo = Object.values<Case>(CASES).filter(({ graders }) =>
    Object.values(graders).some((grader) => grader.type !== 'tool_used' || grader.max !== 0),
  );
  expect(mustDo).toHaveLength(Object.keys(CASES).length);
});
