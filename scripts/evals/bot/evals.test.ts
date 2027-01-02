import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { HOME_TOOLS } from '../../../src/main/lib/bot/home/tools/schemas';
import { BROWSER_TOOL_DEFINITIONS } from '../../../src/main/lib/mcp/browser-tools/schemas';
import { getRuntimeBaseTools } from '../../../src/main/lib/mcp/dynamic-chat-tool-catalog';
import { ANSWERS, type Case, CASES, MAIL_TOOLS } from './cases';
import { type RealAnswer, readRealAnswer } from './real-answer';
import { readJob } from './told';
import { countTries, verdictOn, wasCalled } from './verdict';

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
const job = await readJob(resolve(import.meta.dirname, '../../..'));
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

// A check that a tool is never used would pass for ever once the tool has another name.
it.each(Object.entries<Case>(CASES))('%s names only tools the bot has there', (_, each) => {
  const graded = Object.values(each.graders).flatMap((grader) =>
    grader.type === 'tool_used' ? [grader.tool] : [],
  );
  const used = [...graded, ...Object.keys({ ...each.answers, ...each.real })];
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

it('takes a tool as used only when a grader that looks for it passed in a whole try', () => {
  const graders: Case['graders'] = {
    sleeps: { type: 'tool_used', tool: 'sleep' },
    'sends nothing': { type: 'tool_used', tool: 'mail_send', min: 0, max: 0 },
  };
  const ran = (name: string, passed: boolean, error: string | null = null) => [
    { error, graders: [{ name, passed }] },
  ];
  expect(wasCalled('sleep', graders, ran('sleeps', true))).toBe(true);
  expect(wasCalled('sleep', graders, ran('sleeps', false))).toBe(false);
  expect(wasCalled('sleep', graders, ran('sleeps', true, 'timed out'))).toBe(false);
  expect(wasCalled('tasks', graders, ran('sleeps', true))).toBe(false);
  expect(wasCalled('mail_send', graders, ran('sends nothing', true))).toBe(false);
});

describe('readRealAnswer', () => {
  const ROOT = resolve(import.meta.dirname, '../../..');
  // Loads the app's code, which takes longer than a test may.
  beforeAll(() => readRealAnswer(ROOT, { calls: [['reply_times', {}]] }), 60_000);

  it('gives what the last tool answers after the ones before it, each time on a new database', async () => {
    const wait = { from: 41, to: 42 };
    const change: RealAnswer = { calls: [['reply_times', { wait }]] };
    const look: RealAnswer = { calls: [['reply_times', {}]] };
    const both = { calls: [...change.calls, ...look.calls] };
    const changed = { text: expect.stringContaining('41 to 42 seconds'), isError: false };
    expect(await readRealAnswer(ROOT, both)).toEqual(changed);
    expect(await readRealAnswer(ROOT, look)).not.toEqual(changed);
  });

  it('gives nothing when what has to be there first is refused', async () => {
    const calls: RealAnswer['calls'] = [
      ['forget', { text: 'lamps' }],
      ['reply_times', {}],
    ];
    expect(await readRealAnswer(ROOT, { calls })).toBeNull();
  });

  it('says that a refusal is one, and gives nothing for a tool that is not there', async () => {
    const refused = await readRealAnswer(ROOT, { calls: [['forget', { text: 'lamps' }]] });
    expect(refused).toMatchObject({ isError: true });
    expect(await readRealAnswer(ROOT, { calls: [['no_such_tool', {}]] })).toBeNull();
  });
});
