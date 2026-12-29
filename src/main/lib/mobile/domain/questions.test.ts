import { beforeEach, describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ permissions: vi.fn(), moves: vi.fn() }));
vi.mock('../../socket/streaming/pending-permission', () => ({
  listPendingPermissionRequests: fixture.permissions,
  listPendingMoveChatRequests: fixture.moves,
}));
vi.mock('../../claude/ask-user-question-approval', () => ({
  listPendingQuestionProjections: vi.fn(),
}));
vi.mock('../../trpc/routers/frink-task-signal', () => ({ agentUserQuestionsSchema: {} }));
vi.mock('./context', () => ({ mobileCallers: {}, record: vi.fn(), text: vi.fn() }));
import type { PromptData, SocketPermissionProjection } from '../../../../shared/types/permissions';
import * as approval from '../../claude/ask-user-question-approval';
import * as database from '../../db';
import { seedParent, seedSubAgent } from '../../db/repos/sub-agents/test-fixtures';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as signals from '../../trpc/routers/frink-task-signal';
import * as context from './context';
import { mobilePermissions, mobileQuestions, parkedQuestion } from './questions';

type Asked = Partial<Omit<SocketPermissionProjection, 'prompt'>> & { prompt?: Partial<PromptData> };
let db: TestDb;

/** What the phone gets for one request as `asked` says. */
function asked({ prompt, ...change }: Asked = {}) {
  fixture.permissions.mockReturnValue([
    {
      requestId: 'r',
      chatId: 'c',
      subChatId: 's',
      type: 'bash',
      operation: 'bash',
      path: 'rm scratch.txt',
      reason: 'Tool: Bash',
      projectName: 'Stockroom',
      prompt: { tool: 'Bash', input: undefined, reason: 'no-matching-rule', ...prompt },
      ...change,
    } satisfies SocketPermissionProjection,
  ]);
  return mobilePermissions()[0];
}
const file = (path: string, prompt: Partial<PromptData>) =>
  asked({ type: 'file', operation: 'write', path, prompt });
const connected = (tool: string, input?: PromptData['input']) =>
  asked({
    type: 'mcp_tool',
    operation: 'mcp_tool',
    path: '',
    toolName: tool,
    prompt: { tool, input },
  });

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  fixture.permissions.mockReturnValue([]);
  fixture.moves.mockReturnValue([]);
});
describe('mobile permission review', () => {
  it('asks to run the whole command, and nothing around it', () => {
    const command = `${'echo one && '.repeat(40)}rm scratch.txt`;
    expect(asked({ path: command, reason: 'Harmless' })).toEqual({
      requestId: 'r',
      chatId: 'c',
      subChatId: 's',
      title: 'Run this command?',
      description: command,
      supported: true,
    });
  });
  it('names the project a file is in, else says that it is outside', () => {
    const input = { old_string: 'a', new_string: 'b' };
    const inside = { tool: 'Edit', pathLocation: 'in-current-project', input } as const;
    expect(file('/stockroom/list.ts', inside)).toMatchObject({
      title: 'Allow edit in Stockroom?',
      description: '/stockroom/list.ts',
    });
    expect(file('/etc/hosts', { tool: 'Read', pathLocation: 'outside' })).toMatchObject({
      title: 'Allow read for an external path?',
      description: '/etc/hosts',
    });
  });
  it('names a connected tool as people know it, with all it was given', () => {
    expect(connected('mcp__desk__send_message', { to: 'Sam' })).toMatchObject({
      title: 'Agent wants to use Send Message (desk)',
      description: '{\n  "to": "Sam"\n}',
      supported: true,
    });
  });
  it('shows nothing under a tool that was given nothing', () => {
    expect(connected('mcp__desk__list', {}).description).toBe('');
    expect(connected('mcp__desk__list', undefined).description).toBe('');
  });
  it('names a site once', () => {
    const site = 'https://market.example';
    const grant = file(site, { tool: 'BrowserOrigin', input: { url: site } });
    expect(grant.title).toContain('Let the agent use market.example in the browser?');
    expect(grant.description).toBe('');
  });
  it('keeps what a Flow change and a tool it has no words for were given', () => {
    const input = { flowId: 'flow-1' };
    expect(connected('mcp__frink__frink_flows_patch', input)).toMatchObject({
      title: 'Let the agent change a Flow?',
      description: JSON.stringify(input, null, 2),
    });
    expect(file('', { tool: 'Grep', input: { pattern: 'lamp' } })).toMatchObject({
      title: 'Let the agent use Grep?',
      description: expect.stringContaining('lamp'),
    });
  });
  it('withholds approval when full content cannot be reviewed on mobile', () => {
    expect(asked({ path: 'x'.repeat(12_001) })).toMatchObject({ supported: false });
  });
  it('says which sub-agent asks', () => {
    seedParent(db, 'parent');
    const { chatId } = seedSubAgent(db, 'parent');
    expect(asked({ chatId })).toMatchObject({ subAgentTitle: 'Clean desk photo' });
    expect(asked({ chatId: 'parent' })).not.toHaveProperty('subAgentTitle');
  });
  it('keeps unsupported move requests visible so they do not silently disappear', () => {
    fixture.moves.mockReturnValue([
      { requestId: 'move', chatId: 'c', subChatId: 's', projectName: 'Site' },
    ]);
    expect(mobilePermissions()[0]).toMatchObject({ requestId: 'move', supported: false });
  });
});

describe('parked questions on the phone', () => {
  it('never offers a secret request, which only the desktop form may answer', () => {
    // The context helpers are stubbed for this file; give them their pass-through behaviour here.
    vi.mocked(context.record).mockImplementation((value) => Object(value));
    vi.mocked(context.text).mockImplementation((value, fallback = '') => String(value ?? fallback));
    const agentSignal = {
      state: 'awaiting_input',
      summary: 'Needs STRIPE_KEY',
      secretRequest: { id: 'r', name: 'STRIPE_KEY' },
    };

    const task = { id: 't', status: 'needs_attention', result: { agentSignal } };

    expect(parkedQuestion(task, 'c', 's')).toBeNull();
  });
});

describe('phone questions for a chat with no live question', () => {
  it('uses the driving task it is given instead of looking it up again', async () => {
    vi.mocked(context.record).mockImplementation((value) => Object(value));
    vi.mocked(context.text).mockImplementation((value, fallback = '') => String(value ?? fallback));
    vi.mocked(approval.listPendingQuestionProjections).mockReturnValue([]);
    Object.assign(signals.agentUserQuestionsSchema, { safeParse: () => ({ success: false }) });
    const getDrivingTaskForSubChat = vi.fn();
    Object.assign(context.mobileCallers, { tasks: { getDrivingTaskForSubChat } });
    const agentSignal = { state: 'awaiting_input', summary: 'Pick a colour' };
    const task = { id: 't', status: 'needs_attention', result: { agentSignal } };

    const questions = await mobileQuestions('c', 's', null, { task });

    expect(getDrivingTaskForSubChat).not.toHaveBeenCalled();
    expect(questions).toEqual([
      expect.objectContaining({ id: 't', source: 'parked', title: 'Pick a colour' }),
    ]);
  });
});
