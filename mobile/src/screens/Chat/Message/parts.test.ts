import { describe, expect, it } from 'vitest';
import type { MobileMessage } from '@frink/shared/types/remote/mobile';
import type { MobileAgent } from '@frink/shared/types/remote/mobile-agent';
import {
  attachmentsOf,
  contentGroups,
  copyText,
  newestPictures,
  newsLine,
  toolLabel,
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

it('says in one line how a sub-agent ended', () => {
  const line = (state: MobileAgent['state']) => newsLine({ ...agent, state });
  expect(line('done')).toBe('Codex finished: Clean desk photo');
  expect(line('failed')).toBe('Codex failed: Clean desk photo');
  expect(line('cut_off')).toBe('Codex was cut off: Clean desk photo');
});

describe('toolRunSummary', () => {
  it('names the step that is running', () => {
    expect(toolRunSummary([tool('Read'), tool('Bash', 'running')])).toEqual({
      label: 'Working · Running a command',
      state: 'running',
    });
  });

  it('counts finished steps and never hides a failure or a stop', () => {
    expect(toolRunSummary([tool('A')]).label).toBe('Worked · 1 step');
    expect(toolRunSummary([tool('A'), tool('B', 'failed')]).label).toBe(
      'Worked · 2 steps · 1 failed',
    );
    expect(toolRunSummary([tool('A'), tool('B', 'interrupted')])).toEqual({
      label: 'Stopped · 2 steps',
      state: 'stopped',
    });
  });
});

describe('toolLabel', () => {
  it('says what common tools do in plain words', () => {
    expect(toolLabel('Bash')).toBe('Running a command');
    expect(toolLabel('MultiEdit')).toBe('Editing files');
    expect(toolLabel('Glob')).toBe('Searching the code');
    expect(toolLabel('TodoWrite')).toBe('Updating the plan');
  });

  it('names the service behind a connected tool', () => {
    expect(toolLabel('mcp__github__create_issue')).toBe('Using github');
    expect(toolLabel('mcp__claude_ai_Linear__list_issues')).toBe('Using Linear');
  });

  it('keeps any other name as it is', () => {
    expect(toolLabel('Release task')).toBe('Release task');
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
