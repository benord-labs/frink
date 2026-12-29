import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../../db';
import { deleteSubAgentChats, updateSubAgent } from '../../../db/repos/sub-agents';
import { seedParent, seedSubAgent } from '../../../db/repos/sub-agents/test-fixtures';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import { CUT_OFF, TOO_LONG } from '../../../sub-agents/problems';
import { projectAgentNews, readAgentsOf } from './sub-agents';
import { projectTool } from './tools';

let db: TestDb;
let child: ReturnType<typeof seedSubAgent>;
const linkOf = ({ id, chatId }: { id: string; chatId: string }) => ({
  id,
  chatId,
  agent: 'codex',
  model: null,
  title: 'Old title',
});
type Link = ReturnType<typeof linkOf>;
const askStep = (link: Link) => ({
  type: 'tool-mcp__frink__ask_agent',
  toolCallId: 'call-1',
  state: 'output-available',
  output: [{ type: 'text', text: JSON.stringify({ ...link, state: 'working', next: 'Wait.' }) }],
});
const newsOf = (link: Link, state: string) => ({
  metadata: { source: 'sub-agent', subAgent: { ...link, state } },
});
const shown = () => ({
  chatId: child.chatId,
  subChatId: child.subChatId,
  title: 'Clean desk photo',
  agent: 'codex',
  provider: 'Codex',
});

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  seedParent(db, 'parent');
  child = seedSubAgent(db, 'parent');
});

describe('the step that asked a sub-agent', () => {
  it('says which chat it is and how it stands now, beside what older phones read', async () => {
    const step = { type: 'tool', id: 'call-1', name: 'mcp__frink__ask_agent', state: 'completed' };
    const project = async () =>
      projectTool(askStep(linkOf(child)), 'm:0', { agents: await readAgentsOf('parent-1') });
    expect(await project()).toEqual([{ ...step, agent: { ...shown(), state: 'working' } }]);
    const problem = 'It stopped before it was done.';
    updateSubAgent(db, child.id, { state: 'cut_off', problem });
    expect(await project()).toEqual([
      { ...step, agent: { ...shown(), state: 'cut_off', problem } },
    ]);
  });

  it('is a plain step for another chat’s sub-agent, a refusal, and any other tool', async () => {
    seedParent(db, 'other');
    const stranger = seedSubAgent(db, 'other');
    const agents = await readAgentsOf('parent-1');
    const own = askStep(linkOf(child));
    for (const part of [
      askStep(linkOf(stranger)),
      { ...own, output: [{ type: 'text', text: 'Codex is not signed in.' }] },
      { ...own, state: 'input-available', output: undefined },
      { ...own, type: 'tool-mcp__other__ask_agent' },
    ])
      expect(projectTool(part, 'm:0', { status: 'active', agents })[0]).not.toHaveProperty('agent');
  });
});

describe('why a sub-agent did not get to the end', () => {
  const toldOf = async (problem: string) => {
    updateSubAgent(db, child.id, { state: 'failed', problem });
    const agents = await readAgentsOf('parent-1');
    const [part] = projectTool(askStep(linkOf(child)), 'm:0', { agents });
    return part.type === 'tool' ? part.agent?.problem : null;
  };

  it.each([
    ['Frink stopped it', TOO_LONG],
    ['Frink closed', CUT_OFF],
    ['Claude’s limit', "You've hit your limit · resets 3pm"],
    ['Codex’s limit', 'You’ve hit your usage limit. Try again in 3 hours.'],
    ['a limit that threw', 'Claude usage limit reached. Please try again later.'],
  ])('is told as it is when it is known to be safe: %s', async (_name, problem) => {
    expect(await toldOf(problem)).toBe(problem);
  });

  it.each([
    ['a path', 'ENOENT: no such file, open /srv/stockroom/.env'],
    ['a command’s output', 'Command failed: psql stockroom\nFATAL: no such role'],
    ['a limit with more behind it', "You've hit your limit\n  at /srv/stockroom/index.js"],
    ['a limit it only mentions', 'Reading notes.txt failed: claude usage limit reached'],
  ])('never quotes the provider’s own error: %s', async (_name, problem) => {
    expect(await toldOf(problem)).toBe(
      'The response failed. Open Frink on your computer to see why.',
    );
  });
});

describe('the message that wakes a chat', () => {
  it('is one step that keeps how it ended, whatever the sub-agent does next', async () => {
    const agents = await readAgentsOf('parent-1');
    expect(projectAgentNews('wake', newsOf(linkOf(child), 'done'), agents)).toEqual({
      id: 'wake',
      role: 'assistant',
      text: '',
      parts: [
        {
          type: 'tool',
          id: 'wake',
          name: 'mcp__frink__ask_agent',
          state: 'completed',
          agent: { ...shown(), state: 'done', isNews: true },
        },
      ],
    });
  });

  it('is left out once the sub-agent is deleted', async () => {
    deleteSubAgentChats(db, ['parent']);
    const agents = await readAgentsOf('parent-1');
    expect(projectAgentNews('wake', newsOf(linkOf(child), 'done'), agents)).toBeNull();
  });

  it('is told from the owner’s words and from what an agent writes to a sub-agent', async () => {
    const agents = await readAgentsOf('parent-1');
    for (const metadata of [undefined, {}, { source: 'sub-agent' }, { source: 'desktop' }])
      expect(projectAgentNews('m', { metadata }, agents)).toBeUndefined();
  });
});
