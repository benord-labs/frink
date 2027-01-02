import { describe, expect, it } from 'vitest';
import type { MobileMessage } from '@frink/shared/types/remote/mobile';
import {
  answerStart,
  attachmentsOf,
  contentGroups,
  copyPlace,
  copyText,
  newestPictures,
  nextAnswerStart,
  realSteps,
  toolRunSummary,
  type Tool,
} from './parts';

const tool = (name: string, state: Tool['state'] = 'completed'): Tool => ({
  type: 'tool',
  id: name,
  name,
  state,
});

const agent = {
  chatId: 'c1',
  subChatId: 's1',
  title: 'Clean desk photo',
  provider: 'Codex',
  state: 'working',
} as const;

describe('contentGroups', () => {
  it('lets a sub-agent stand on its own between the steps around it', () => {
    const parts = [tool('Read'), { ...tool('ask'), agent }, tool('Edit'), tool('Bash')];
    const groups = contentGroups({ id: 'm', role: 'assistant', text: '', parts });
    expect(groups).toEqual([
      { type: 'tools', tools: [tool('Read')] },
      { type: 'agent', agent },
      { type: 'tools', tools: [tool('Edit'), tool('Bash')] },
    ]);
    expect(copyText(groups)).toBe('');
  });

  it('merges adjacent tool steps and keeps steers in reading order', () => {
    const message: MobileMessage = {
      id: 'm',
      role: 'assistant',
      text: '',
      parts: [
        tool('Grep'),
        tool('Read'),
        { type: 'text', text: 'Found it.' },
        { type: 'steer', text: 'Use the helper.' },
        { type: 'text', text: '  ' },
        tool('Edit'),
      ],
    };
    expect(contentGroups(message).map((group) => group.type)).toEqual([
      'tools',
      'text',
      'steer',
      'tools',
    ]);
  });

  it('keeps a plan as its own group, copied after the prose before it', () => {
    const plan = { type: 'plan', id: 'p1', text: '## Steps' } as const;
    const groups = contentGroups({
      id: 'm',
      role: 'assistant',
      text: 'Here is the plan.',
      parts: [{ type: 'text', text: 'Here is the plan.' }, plan],
    });
    expect(groups).toEqual([{ type: 'text', text: 'Here is the plan.' }, plan]);
    expect(copyText(groups)).toBe('Here is the plan.\n\n## Steps');
  });

  it('keeps the badge runs of prose and steers, and copies their plain text', () => {
    const runs = [{ text: 'a.ts', mention: 'file' as const }, { text: ' tidy it' }];
    const message: MobileMessage = {
      id: 'm',
      role: 'user',
      text: 'a.ts tidy it',
      parts: [
        { type: 'text', text: 'a.ts tidy it', runs },
        { type: 'steer', text: 'a.ts tidy it', runs },
      ],
    };
    const groups = contentGroups(message);
    expect(groups).toEqual([
      { type: 'text', text: 'a.ts tidy it', runs },
      { type: 'steer', text: 'a.ts tidy it', runs },
    ]);
    expect(copyText(groups)).toBe('a.ts tidy it');
  });

  it('falls back to the plain text when a message has no parts', () => {
    expect(contentGroups({ id: 'm', role: 'user', text: 'Hi' })).toEqual([
      { type: 'text', text: 'Hi' },
    ]);
  });
});

it('copies prose only', () => {
  expect(
    copyText([
      { type: 'text', text: 'One' },
      { type: 'tools', tools: [tool('Bash')] },
      { type: 'steer', text: 'Not me' },
      { type: 'text', text: 'Two' },
    ]),
  ).toBe('One\n\nTwo');
});

describe('a finished reply', () => {
  const words = (text: string) => ({ type: 'text' as const, text });
  const reply = (...parts: NonNullable<MobileMessage['parts']>): MobileMessage => ({
    id: 'm',
    role: 'assistant',
    text: '',
    parts,
  });
  const folded = (message: MobileMessage) => contentGroups(message, answerStart(message));

  it('folds the remarks and steps before its answer', () => {
    const groups = folded(
      reply(words('Let me look.'), tool('Grep'), words('Found it.'), tool('Edit'), words('Fixed.')),
    );
    expect(groups).toEqual([
      {
        type: 'work',
        groups: [
          { type: 'text', text: 'Let me look.' },
          { type: 'tools', tools: [tool('Grep')] },
          { type: 'text', text: 'Found it.' },
          { type: 'tools', tools: [tool('Edit')] },
        ],
      },
      { type: 'text', text: 'Fixed.' },
    ]);
    expect(copyText(groups)).toBe('Let me look.\n\nFound it.\n\nFixed.');
  });

  it('keeps cards, plans, pictures, steers and answered questions in sight', () => {
    const answered = { outcome: 'skipped' as const, questions: [{ label: 'Wall', answer: '' }] };
    const picture = {
      type: 'attachment' as const,
      kind: 'image' as const,
      name: 'Lamp',
      picture: 'made:lamp',
    };
    const plan = { type: 'plan' as const, id: 'p1', text: '## Steps' };
    const groups = folded(
      reply(
        tool('Read'),
        { ...tool('ask'), agent },
        tool('Edit'),
        { ...tool('AskUserQuestion'), answered },
        picture,
        plan,
        { type: 'steer', text: 'Darker.' },
        words('Done.'),
      ),
    );
    expect(groups.map(({ type }) => type)).toEqual([
      'work',
      'agent',
      'answered',
      'pictures',
      'plan',
      'steer',
      'text',
    ]);
    expect(groups[0]).toEqual({
      type: 'work',
      groups: [{ type: 'tools', tools: [tool('Read'), tool('Edit')] }],
    });
  });

  it('folds an earlier remark that stands next to the answer', () => {
    expect(folded(reply(tool('Bash'), words('Started it.'), words('All passed.')))).toEqual([
      {
        type: 'work',
        groups: [
          { type: 'tools', tools: [tool('Bash')] },
          { type: 'text', text: 'Started it.' },
        ],
      },
      { type: 'text', text: 'All passed.' },
    ]);
  });

  it('keeps a subagent that still works in sight, and folds it once it is done', () => {
    const message = (state: Tool['state']) =>
      reply(tool('Read'), tool('Task', state), tool('Bash'), words('It looks around.'));
    expect(folded(message('running'))).toEqual([
      { type: 'work', groups: [{ type: 'tools', tools: [tool('Read'), tool('Bash')] }] },
      { type: 'tools', tools: [tool('Task', 'running')] },
      { type: 'text', text: 'It looks around.' },
    ]);
    expect(folded(message('completed')).map(({ type }) => type)).toEqual(['work', 'text']);
  });

  it('counts the drawing of a picture as a step, as the computer does', () => {
    const drawn = {
      type: 'attachment' as const,
      kind: 'image' as const,
      name: 'Picture',
      picture: 'drawn:ig_1:m',
    };
    const typesOf = (message: MobileMessage) => folded(message).map(({ type }) => type);
    expect(typesOf(reply(words('On it.'), drawn, words('Here it is.')))).toEqual([
      'work',
      'pictures',
      'text',
    ]);
    expect(typesOf(reply(tool('Read'), words('Drawing it.'), drawn))).toEqual([
      'tools',
      'text',
      'pictures',
    ]);
  });

  it('folds once it is over, and stays folded when background work wakes it up again', () => {
    const done = reply(tool('Read'), words('The tests run.'));
    expect(nextAnswerStart(-1, done, 'running')).toBe(-1);
    expect(nextAnswerStart(-1, done, 'background')).toBe(1);
    const again = reply(tool('Read'), words('The tests run.'), tool('Edit', 'running'));
    expect(nextAnswerStart(1, again, 'running')).toBe(1);
  });

  it('has no answer to fold before when it ends in a step, or took none', () => {
    expect(answerStart(reply(words('Looking.'), tool('Bash')))).toBe(-1);
    expect(answerStart(reply(words('Hello.')))).toBe(-1);
    expect(answerStart({ id: 'm', role: 'assistant', text: 'Hello.' })).toBe(-1);
    expect(answerStart(reply(tool('Bash'), words('Done.')))).toBe(1);
  });
});

describe('toolRunSummary', () => {
  it('names the step that is running', () => {
    expect(toolRunSummary([tool('Read'), tool('Bash', 'running')])).toEqual({
      label: 'Running command',
      state: 'running',
    });
  });

  it('stays live between two steps of a reply being written', () => {
    expect(toolRunSummary([tool('Read')], true)).toEqual({
      label: 'Read a file',
      state: 'running',
    });
    expect(toolRunSummary([tool('Thinking')], true).label).toBe('Thinking');
  });

  it('says what was done, and never hides a failure or a stop', () => {
    const steps = [tool('Bash'), tool('Thinking'), tool('Bash'), tool('Read')];
    expect(toolRunSummary(steps)).toEqual({ label: 'Ran 2 commands, read 1 file', state: 'done' });
    expect(toolRunSummary([...steps, tool('Bash', 'failed')])).toEqual({
      label: 'Ran 3 commands, read 1 file · 1 failed',
      state: 'failed',
    });
    expect(toolRunSummary([tool('Edit', 'interrupted')])).toEqual({
      label: 'Edited 1 file · Stopped',
      state: 'stopped',
    });
    expect(toolRunSummary([tool('Thinking')]).label).toBe('Thought');
  });

  it('leaves out bookkeeping and thoughts', () => {
    const parts = [tool('TaskOutput'), tool('ExitPlanMode')];
    expect(contentGroups({ id: 'm', role: 'assistant', text: '', parts })).toEqual([]);
    expect(realSteps([tool('Thinking'), tool('Read')])).toEqual([tool('Read')]);
  });
});

describe('pictures', () => {
  const picture = (name: string) => ({
    type: 'attachment' as const,
    kind: 'image' as const,
    name,
    picture: `made:${name}`,
  });
  const chip = { type: 'attachment' as const, kind: 'image' as const, name: 'Recording' };
  const message = (role: string): MobileMessage => ({
    id: role,
    role,
    text: '',
    parts: [
      tool('Bash'),
      picture('before'),
      picture('after'),
      { type: 'text', text: 'Done.' },
      chip,
    ],
  });

  it('stand where they came up in a reply, and above the words of the user', () => {
    const reply = message('assistant');
    expect(contentGroups(reply).map((group) => group.type)).toEqual(['tools', 'pictures', 'text']);
    expect(attachmentsOf(reply)).toEqual([chip]);
    const own = message('user');
    expect(contentGroups(own).map((group) => group.type)).toEqual(['tools', 'text']);
    expect(attachmentsOf(own)).toHaveLength(3);
  });

  it('come unasked for the newest only', () => {
    const newest = newestPictures([message('user'), message('assistant')], 3);
    expect([...newest]).toEqual(['made:after', 'made:before']);
    expect(newestPictures([], 3).size).toBe(0);
  });
});

describe('copyPlace', () => {
  const reply = contentGroups({
    id: 'm',
    role: 'assistant',
    text: '',
    parts: [tool('Read'), { type: 'text', text: 'Found it.' }, tool('Edit')],
  });

  it('puts Copy under the last words, not under the steps after them', () => {
    expect(copyPlace(reply, 'idle')).toBe(1);
    expect(copyPlace(contentGroups({ id: 'm', role: 'assistant', text: '' }), 'idle')).toBe(-1);
  });

  it('keeps Copy away until the reply is finished', () => {
    expect(copyPlace(reply, 'running')).toBe(-1);
  });
});
