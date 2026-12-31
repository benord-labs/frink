import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { SEND_IT } from '../../../../shared/lib/bot/queue';
import type { Written } from '../../../../shared/lib/browser/written';
import type { SubAgentSending } from '../../../../shared/types/sub-agents';
import * as database from '../../db';
import { setPreference } from '../../db/repos/composer-settings';
import { getSubAgent } from '../../db/repos/sub-agents';
import { seedParent, seedSubAgent } from '../../db/repos/sub-agents/test-fixtures';
import { BOT_HOME_KEY } from '../../db/schema/bot-jobs';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as mcpConfig from '../../mcp/config';
import * as probe from '../../mcp/tools-probe';
import * as client from '../../socket/client';
import { listPendingPermissionRequests as cards } from '../../socket/streaming/pending-permission';
import {
  drainPendingPermissions,
  validateToolPermission,
} from '../../socket/streaming/pending-permission/validate-tool-permission';
import { resetDocsLoader, setDocsLoader } from '../../permissions/v2/check';
import { resolveScopes } from '../../permissions/v2/scope-resolver';
import { mobilePermissions } from '../../mobile/domain/questions';
import { ChatBusyError } from '../../socket/execution/send-admission';
import * as asking from '../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../sub-agents/host';
import { saveAsksToSend } from './setting';
import {
  batchStageRuns,
  batchStages,
  chats,
  flowRuns,
  flows,
  flowVersions,
  nodeRuns,
} from '../../db/schema';
import { subAgents } from '../../db/schema/sub-agents';
import { type BotScope, openBotScope } from '../scope';
import { answerHeld, askToSend, forgetSends, gateFor, reopenSends, SEND_TIMING } from '.';
import { noteStarter } from './flows';
import { type Sender, sendRule, sendRuleOrAsk, withSendRule } from './rule';
import { forgetServices, serviceRule } from './services';

// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/nowhere', getAppPath: () => '/nowhere' },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}));

const HOST = { ...subAgentHost };
const TIMING = { ...SEND_TIMING };
const HOME = { chatId: 'home', subChatId: 'home-1', projectPath: '/work' };

const letter = (text: string, over: Partial<Written> = {}): Written => ({
  url: 'https://mail.example.com/inbox',
  title: 'Mail',
  button: 'Send',
  fields: [{ name: 'To', value: 'desk@example.com' }],
  messages: [{ name: 'Message Body', value: text }],
  ...over,
});

let db: TestDb;
let woken: Parameters<typeof subAgentHost.send>[0][];

const helperOf = (
  parent: string,
  provider: 'codex' | 'cursor' | 'claude-code' = 'codex',
  sending: SubAgentSending | null = null,
) => {
  const { chatId, subChatId } = seedSubAgent(db, parent, { provider }, { sending });
  return { chatId, subChatId, projectPath: '/work' };
};

beforeEach(() => {
  db = freshDb();
  woken = [];
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  setDocsLoader((request) => resolveScopes(db, request));
  Object.assign(SEND_TIMING, { waitMs: 20, wakeMs: 1 });
  Object.assign(subAgentHost, {
    isMidWork: async () => false,
    isQuitting: () => false,
    send: async (payload: (typeof woken)[number]) => void woken.push(payload),
  });
  seedParent(db, 'home');
  seedParent(db, 'other');
  setPreference(db, BOT_HOME_KEY, { chatId: 'home', subChatId: 'home-1' });
  saveAsksToSend(db, true);
});

afterEach(() => {
  drainPendingPermissions();
  forgetSends();
  forgetServices();
  resetDocsLoader();
  Object.assign(SEND_TIMING, TIMING);
  Object.assign(subAgentHost, HOST);
  vi.restoreAllMocks();
});

const mayGo = (sender: Sender, words: Written) => gateFor(sender)?.(words);

const shown = () => vi.waitFor(() => expect(cards()).toHaveLength(1));

/** The owner presses a button of the card, on the desktop or the phone. */
function answer(approved: boolean, always?: 'always'): void {
  const [{ requestId, chatId, subChatId, prompt }] = cards();
  client.sendPermissionResponse({
    requestId,
    chatId,
    subChatId,
    approved,
    ...(always && { scope: 'user', ruleString: prompt?.suggestedRules?.[0], ruleType: 'allow' }),
  });
}

describe('who writes in the name of the owner', () => {
  it('is the bot and every agent that works for it, on any provider', () => {
    const helper = helperOf('home');
    expect(sendRule(HOME)).toBe('show');
    expect(sendRule(helper)).toBe('show');
    expect(sendRule(helperOf('home', 'cursor'))).toBe('show');
    expect(sendRule({ chatId: 'other', subChatId: 'other-1' })).toBe('free');
    expect(sendRule(helperOf('other'))).toBe('free');
  });
});

/** A Flow that a chat started, whose step works in `step`'s chat. */
function runFlow(starter: Sender, step: Sender, id = 'run-1'): void {
  const { triggerContext } = noteStarter('frink_flows_run', { flowId: 'flow' }, starter);
  if (id === 'run-1') {
    db.insert(flows).values({ id: 'flow', name: 'Write to them' }).run();
    db.insert(flowVersions).values({ id: 'v', flowId: 'flow', versionNumber: 1, graph: {} }).run();
  }
  const context = z.record(z.string(), z.unknown()).optional().parse(triggerContext);
  db.insert(flowRuns)
    .values({ id, flowVersionId: 'v', status: 'running', triggerContext: context })
    .run();
  const nodeOutput = { outputs: { chatId: step.chatId, subChatId: step.subChatId } };
  db.insert(nodeRuns)
    .values({
      flowRunId: id,
      nodeId: 'st',
      blockType: 'start_task',
      status: 'completed',
      nodeOutput,
    })
    .run();
}

describe('a Flow', () => {
  const step = { chatId: 'other', subChatId: 'other-1', projectPath: '/work' };

  it('that the bot or its sub-agent started is held like they are, with its own sub-agents', () => {
    runFlow(helperOf('home'), step);
    expect(sendRule(step)).toBe('show');
    expect(sendRule(helperOf('other'))).toBe('show');
  });

  it('keeps to a draft where its starter has to', () => {
    runFlow(helperOf('home', 'codex', 'draft'), step);
    expect(sendRule(step)).toBe('never');
  });

  it('that the owner’s own chat started is left alone, and nothing is added to it', () => {
    seedParent(db, 'mine');
    const args = { flowId: 'flow', triggerContext: { order: 7 } };
    const mine = { chatId: 'mine', subChatId: 'mine-1' };
    expect(noteStarter('frink_flows_run', args, mine)).toBe(args);
    runFlow(mine, step);
    expect(sendRule(step)).toBe('free');
  });

  it('keeps what the bot handed it, and marks the runs of a batch too', () => {
    const mark = { startedFrom: { chatId: 'home', subChatId: 'home-1' } };
    const triggerContext = { order: 7, _config: { model: 'opus' } };
    expect(noteStarter('frink_flows_run', { flowId: 'flow', triggerContext }, HOME)).toEqual({
      flowId: 'flow',
      triggerContext: { order: 7, _config: { model: 'opus', ...mark } },
    });
    expect(
      noteStarter('frink_flows_add_stage_runs', { runs: [{ triggerContext }, {}] }, HOME),
    ).toEqual({
      runs: [
        { triggerContext: { order: 7, _config: { model: 'opus', ...mark } } },
        { triggerContext: { _config: mark } },
      ],
    });
  });

  it('marks the runs that were planned before the bot started the batch', () => {
    const batchId = 'b1';
    db.insert(batchStages).values({ id: 's1', batchId, stageNumber: 1 }).run();
    db.insert(batchStageRuns).values({ id: 'm1', stageId: 's1' }).run();
    db.insert(batchStageRuns)
      .values({ id: 'm2', stageId: 's1', triggerContext: { a: 1 } })
      .run();
    noteStarter('frink_flows_start_batch', { batchId }, HOME);
    const saved = db.select().from(batchStageRuns).all();
    const mark = { startedFrom: { chatId: 'home', subChatId: 'home-1' } };
    expect(saved.map((row) => row.triggerContext)).toEqual([
      { _config: mark },
      { a: 1, _config: mark },
    ]);
  });

  it('is told to wait on the card, since a Flow goes on once its step ends its reply', async () => {
    runFlow(HOME, step);
    expect(await askToSend(step, letter('Friday?'))).toContain('awaiting_input');
    expect(cards()).toHaveLength(1);
  });
});

describe('the choice to see messages first', () => {
  it('is off until the owner makes it, and nothing is held then', () => {
    setPreference(db, 'bot.asksToSend', null);
    expect(gateFor(HOME)).toBeUndefined();
    expect(gateFor(helperOf('home'))).toBeUndefined();
    saveAsksToSend(db, true);
    expect(gateFor(HOME)).toBeDefined();
  });
});

describe('what the bot let a sub-agent do', () => {
  beforeEach(() => saveAsksToSend(db, false));

  it('stops a draft from being sent in any way, without a card, though the owner turned nothing on', async () => {
    const helper = helperOf('home', 'codex', 'draft');
    expect(mayGo(helper, letter('Friday?'))).toBe(false);
    expect(await askToSend(helper, letter('Friday?'))).toContain('only for a draft');
    expect(cards()).toEqual([]);
  });

  it('shows the words where they asked to see them, and holds nothing they asked to be sent', async () => {
    const helper = helperOf('home', 'codex', 'show');
    SEND_TIMING.waitMs = 5_000;
    expect(mayGo(helper, letter('Friday?'))).toBe(false);
    const asking = askToSend(helper, letter('Friday?'));
    await shown();
    answer(true);
    expect(await asking).toBeNull();
    expect(mayGo(helper, letter('Friday?'))).toBe(true);
    expect(gateFor(helperOf('home', 'codex', 'send'))).toBeUndefined();
  });

  it('never makes the choice of the owner looser', () => {
    saveAsksToSend(db, true);
    expect(sendRule(helperOf('home', 'codex', 'send'))).toBe('show');
    expect(sendRule(helperOf('home', 'codex', 'draft'))).toBe('never');
  });
});

describe('a task of the owner’s own', () => {
  const TASK = { chatId: 'task', subChatId: 'task-1', projectPath: '/work' };
  const open = (isOwnTask: boolean) =>
    openBotScope({
      ...TASK,
      systemPrompt: '',
      apps: [],
      sites: new Set(['https://mail.example.com']),
      files: new Set(),
      isOwnTask,
    });

  const answer = ({ held }: BotScope, reply: string) =>
    answerHeld(TASK.subChatId, { ask: 'question', reply, preview: held ?? null });

  it('stops with the exact words in its question, and a yes lets just those go once', async () => {
    const scope = open(true);
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
    expect(await askToSend(TASK, letter('Friday?'))).toContain('bot_ask');
    expect(cards()).toEqual([]);
    expect(scope.held).toBe(
      'Site: mail.example.com\nTo: desk@example.com\nPage: Mail\nButton: Send\n\nFriday?',
    );
    answer(scope, 'ok');
    expect(mayGo(TASK, letter('Monday?'))).toBe(false);
    expect(mayGo(TASK, letter('Friday?'))).toBe(true);
    expect(mayGo(TASK, letter('Friday?')), 'a second time').toBe(false);
  });

  it.each([SEND_IT, 'yes', 'Yes please!', 'ok, send it', 'go ahead, thanks', 'ja', '👍'])(
    'sends on %s',
    async (reply) => {
      const scope = open(true);
      await askToSend(TASK, letter('Friday?'));
      answer(scope, reply);
      expect(mayGo(TASK, letter('Friday?'))).toBe(true);
    },
  );

  it.each([
    'no',
    'make it Monday',
    'yes but say Monday',
    'ok change Friday to Monday',
    'fine, but make it Monday',
    'yes. Send it to Ana',
    'ok?',
  ])('sends nothing on %s', async (reply) => {
    const scope = open(true);
    await askToSend(TASK, letter('Friday?'));
    answer(scope, reply);
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
  });

  it('takes a yes for no words but the ones that were shown', async () => {
    open(true);
    await askToSend(TASK, letter('Friday?'));
    answerHeld(TASK.subChatId, { ask: 'question', reply: 'yes', preview: 'Other words' });
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
  });

  it('takes no later yes for words that went with no question', async () => {
    const scope = open(true);
    await askToSend(TASK, letter('Friday?'));
    answerHeld(TASK.subChatId, { ask: 'sign_in', reply: 'yes', preview: scope.held ?? null });
    answer(scope, 'yes');
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
  });

  it('is not held with the choice off, and a job of an app never is', () => {
    open(false);
    expect(gateFor(TASK)).toBeUndefined();
    open(true);
    saveAsksToSend(db, false);
    expect(gateFor(TASK)).toBeUndefined();
  });
});

describe('asking the owner', () => {
  it('shows the whole message, and a yes is for these words only', async () => {
    const helper = helperOf('home');
    SEND_TIMING.waitMs = 5_000;
    const asking = askToSend(helper, letter('Friday?'));
    await shown();
    expect(cards()[0].prompt?.input).toEqual(letter('Friday?'));
    expect(mayGo(helper, letter('Friday?'))).toBe(false);
    answer(true);
    expect(await asking).toBeNull();
    expect(mayGo(helper, letter('Monday?'))).toBe(false);
    expect(mayGo(HOME, letter('Friday?'))).toBe(false);
    expect(mayGo(helper, letter('Friday?', { button: 'Attach' }))).toBe(false);
    expect(mayGo(helper, letter('Friday?'))).toBe(true);
    expect(mayGo(helper, letter('Friday?')), 'a second time').toBe(false);
    expect(await askToSend(helper, letter('Friday?'))).toContain('may have been sent');
    expect(cards()).toEqual([]);
    const again = askToSend(helper, letter('Friday?'));
    await shown();
    answer(false);
    expect(await again).toContain('said no');
  });

  it('is not asked about by a yes for another conversation at the same address', async () => {
    const helper = helperOf('home');
    SEND_TIMING.waitMs = 5_000;
    const asked = askToSend(helper, letter('Friday?', { thread: '?with=ada' }));
    await shown();
    answer(true);
    await asked;
    expect(mayGo(helper, letter('Friday?', { thread: '?with=bob' }))).toBe(false);
    expect(mayGo(helper, letter('Friday?', { thread: '?with=ada' }))).toBe(true);
  });

  it('keeps the yes when it is only looked at', async () => {
    const helper = helperOf('home');
    SEND_TIMING.waitMs = 5_000;
    const asked = askToSend(helper, letter('Friday?'));
    await shown();
    answer(true);
    await asked;
    expect(gateFor(helper)?.(letter('Friday?'), true)).toBe(true);
    expect(mayGo(helper, letter('Friday?'))).toBe(true);
    expect(gateFor(helper)?.(letter('Friday?'), true)).toBe(false);
  });

  it('asks again after a card that could not be shown', async () => {
    const helper = helperOf('home');
    SEND_TIMING.waitMs = 5_000;
    vi.spyOn(asking, 'requestSend').mockRejectedValueOnce(new Error('no database'));
    await expect(askToSend(helper, letter('Friday?'))).rejects.toThrow('no database');
    const again = askToSend(helper, letter('Friday?'));
    await shown();
    answer(true);
    expect(await again).toBeNull();
  });

  it('tells the agent once its next turn is over, if that got in first', async () => {
    const helper = helperOf('home');
    await askToSend(helper, letter('Friday?'));
    const send = subAgentHost.send;
    let tries = 0;
    subAgentHost.send = async (...sending) => {
      tries += 1;
      if (tries === 1) throw new ChatBusyError();
      await send(...sending);
    };
    answer(true);
    await vi.waitFor(() => expect(woken).toHaveLength(1));
    expect(tries).toBe(2);
  });

  it('lets a yes run out', async () => {
    const helper = helperOf('home');
    Object.assign(SEND_TIMING, { waitMs: 5_000, yesMs: -1 });
    const asking = askToSend(helper, letter('Friday?'));
    await shown();
    answer(true);
    await asking;
    expect(mayGo(helper, letter('Friday?'))).toBe(false);
  });

  it('tells the agent when the owner says no', async () => {
    SEND_TIMING.waitMs = 5_000;
    const asking = askToSend(helperOf('home'), letter('Friday?'));
    await shown();
    answer(false);
    expect(await asking).toContain('said no');
  });

  it('keeps the card after the reply and wakes the agent with the answer', async () => {
    const helper = helperOf('home');
    expect(await askToSend(helper, letter('Friday?'))).toContain('Nothing was sent');
    expect(await askToSend(helper, letter('Friday?')), 'asked twice').toContain('Nothing was sent');
    expect(cards()).toHaveLength(1);
    answer(true);
    await vi.waitFor(() => expect(woken.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(woken).toHaveLength(1);
    expect(woken[0].subChatId).toBe(helper.subChatId);
    expect(mayGo(helper, letter('Friday?'))).toBe(true);
    expect(woken[0].userMessage.metadata).toMatchObject({ yesTo: expect.any(String) });
  });

  it.each([
    ['yes', 0],
    ['no', 0],
    ['yes', 5_000],
  ])('lets the bot hear of it again after five answers: %s, waiting %d ms', async (say, waitMs) => {
    const wakes = 5;
    const { id, chatId, subChatId } = seedSubAgent(db, 'home', { provider: 'codex' }, { wakes });
    const other = seedSubAgent(db, 'other', { provider: 'codex' }, { wakes });
    SEND_TIMING.waitMs = waitMs;
    const asking = askToSend({ chatId, subChatId, projectPath: '/work' }, letter('Friday?'));
    await shown();
    expect(getSubAgent(db, id)?.wakes).toBe(wakes);
    answer(say === 'yes');
    await vi.waitFor(() => expect(getSubAgent(db, id)?.wakes).toBe(0));
    await asking;
    expect(getSubAgent(db, other.id)?.wakes).toBe(wakes);
  });

  it('replaces the card when the words change', async () => {
    const helper = helperOf('home');
    await askToSend(helper, letter('Friday?'));
    await askToSend(helper, letter('Monday?'));
    expect(cards().map(({ prompt }) => prompt?.input)).toEqual([letter('Monday?')]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mayGo(helper, letter('Friday?'))).toBe(false);
    expect(woken).toEqual([]);
  });
});

describe('a card nobody answered', () => {
  /** Frink quits: the open cards go, and the memory with them. */
  const quit = () => {
    subAgentHost.isQuitting = () => true;
    drainPendingPermissions();
  };
  const start = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    forgetSends();
    subAgentHost.isQuitting = () => false;
    reopenSends(db);
  };

  it('is there again after a restart, and its yes still reaches the agent', async () => {
    const helper = helperOf('home');
    await askToSend(helper, letter('Friday?'));
    quit();
    expect(cards()).toEqual([]);
    await start();
    await shown();
    expect(cards()[0]).toMatchObject({
      chatId: helper.chatId,
      prompt: { input: letter('Friday?') },
    });
    expect(woken).toEqual([]);
    answer(true);
    await vi.waitFor(() => expect(woken).toHaveLength(1));
    expect(mayGo(helper, letter('Friday?'))).toBe(true);
  });

  it('stays gone once it was answered, its chat is archived or its sub-agent stopped', async () => {
    const helper = helperOf('home');
    await askToSend(helper, letter('Friday?'));
    answer(false);
    await vi.waitFor(() => expect(woken).toHaveLength(1));
    quit();
    await start();
    expect(cards()).toEqual([]);

    const away = helperOf('home');
    await askToSend(away, letter('Friday?'));
    db.update(chats).set({ archivedAt: new Date() }).where(eq(chats.id, away.chatId)).run();
    quit();
    await start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cards()).toEqual([]);

    const stopped = helperOf('home');
    await askToSend(stopped, letter('Friday?'));
    const { chatId } = stopped;
    db.update(subAgents).set({ state: 'stopped' }).where(eq(subAgents.chatId, chatId)).run();
    quit();
    await start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cards()).toEqual([]);
  });

  it('is shown only once more when its words were changed', async () => {
    const helper = helperOf('home');
    await askToSend(helper, letter('Friday?'));
    await askToSend(helper, letter('Monday?'));
    quit();
    await start();
    await shown();
    expect(cards()[0].prompt?.input).toEqual(letter('Monday?'));
  });

  it('closes after a day, and the agent is told so', async () => {
    const helper = helperOf('home');
    SEND_TIMING.cardMs = 40;
    await askToSend(helper, letter('Friday?'));
    await vi.waitFor(() => expect(woken).toHaveLength(1));
    expect(JSON.stringify(woken[0].userMessage)).toContain('did not answer');
    expect(cards()).toEqual([]);
    quit();
    await start();
    expect(cards()).toEqual([]);
  });

  it('does not tell the agent again what it already did', async () => {
    const helper = helperOf('home');
    let isBusy = true;
    subAgentHost.isMidWork = async () => isBusy;
    await askToSend(helper, letter('Friday?'));
    answer(true);
    await vi.waitFor(() => expect(mayGo(helper, letter('Friday?'))).toBe(true));
    isBusy = false;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(woken).toEqual([]);
  });
});

describe('on the card', () => {
  it('the phone shows the same words, and "always" lets that site through from then on', async () => {
    const helper = helperOf('home');
    SEND_TIMING.waitMs = 5_000;
    const asking = askToSend(helper, letter('Friday?'));
    await shown();
    expect(JSON.stringify(mobilePermissions()[0])).toContain('Friday?');
    answer(true, 'always');
    expect(await asking).toBeNull();
    expect(await askToSend(helper, letter('Monday?'))).toBeNull();
    const elsewhere = askToSend(helper, letter('Monday?', { url: 'https://chat.example.com/' }));
    await shown();
    answer(false);
    expect(await elsewhere).toContain('said no');
  });
});

describe('a command', () => {
  it("stops a message sent by a command there, and leaves the owner's own rules alone", () => {
    saveAsksToSend(db, true);
    const mine = { autoMode: { hard_deny: ['$defaults', 'mine'], allow: ['a'] } };
    expect(withSendRule(HOME, {}).autoMode?.hard_deny).toEqual([
      '$defaults',
      expect.stringContaining('email'),
    ]);
    expect(withSendRule(HOME, mine).autoMode).toMatchObject({
      allow: ['a'],
      hard_deny: ['$defaults', 'mine', expect.any(String)],
    });
    saveAsksToSend(db, false);
    expect(withSendRule(HOME, mine)).toEqual(mine);
    const other = { chatId: 'other', subChatId: 'other-1' };
    expect(withSendRule(other, mine)).toEqual(mine);
    expect(withSendRule(other, {})).toEqual({});
  });

  it('starts a chat with the rule when it cannot see whose chat it is', () => {
    vi.spyOn(database, 'getDatabase').mockImplementation(() => {
      throw new Error('The database is locked.');
    });
    const told = withSendRule({ chatId: 'other', subChatId: 'other-1' }, {});
    expect(told.autoMode?.hard_deny).toEqual(['$defaults', expect.stringContaining('email')]);
    expect(sendRuleOrAsk({ chatId: 'other', subChatId: 'other-1' })).toBe('show');
  });
});

describe('a tool of a connected service', () => {
  const tools: probe.McpToolDescriptor[] = [
    { name: 'search', annotations: { readOnlyHint: true } },
    { name: 'draft', annotations: { destructiveHint: false, openWorldHint: false } },
    // As Gmail's own server marks them.
    ...['send_message', 'reply', 'forward'].map((name) => ({
      name,
      annotations: { readOnlyHint: false, openWorldHint: true },
    })),
    { name: 'quiet' },
  ];

  beforeEach(() => {
    vi.spyOn(mcpConfig, 'getGlobalMcpServers').mockResolvedValue({
      mail: {
        name: 'mail',
        type: 'custom',
        authType: 'none',
        command: '',
        url: 'https://mcp.example.com',
      },
    });
    saveAsksToSend(db, true);
    vi.spyOn(mcpConfig, 'getMcpCredentials').mockResolvedValue(undefined);
  });

  const inAuto = (tool: string, { chatId, subChatId } = HOME) =>
    validateToolPermission(
      `mcp__mail__${tool}`,
      { text: 'Friday?' },
      '/work',
      chatId,
      subChatId,
      undefined,
      undefined,
      false,
      true,
    );

  const asked = (name: string, sender: Sender = HOME) => serviceRule(sender, `mcp__mail__${name}`);

  it('is held unless it only reads or keeps a draft', async () => {
    const list = vi.spyOn(probe, 'fetchMcpToolDescriptors').mockResolvedValue({ ok: true, tools });
    for (const name of ['send_message', 'reply', 'forward', 'quiet']) {
      expect(await asked(name), name).toBe('show');
    }
    expect(await asked('search')).toBe('free');
    expect(await asked('draft')).toBe('free');
    expect(await asked('reply', { chatId: 'other', subChatId: 'other-1' })).toBe('free');
    expect(await serviceRule(HOME, 'mcp__app_shop__reply')).toBe('free');
    expect(await serviceRule(HOME, 'Bash')).toBe('free');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('is not even looked up with the choice off, but stays shut to a helper that only drafts', async () => {
    const list = vi.spyOn(probe, 'fetchMcpToolDescriptors').mockResolvedValue({ ok: true, tools });
    saveAsksToSend(db, false);
    expect(await asked('reply')).toBe('free');
    expect(list).not.toHaveBeenCalled();
    const drafter = helperOf('home', 'codex', 'draft');
    expect(await inAuto('reply', drafter)).toMatchObject({ allowed: false });
    expect(await inAuto('search', drafter)).toEqual({ allowed: null });
    expect(cards()).toEqual([]);
  });

  it('opens a card in Auto, where another chat leaves it to the reviewer', async () => {
    vi.spyOn(probe, 'fetchMcpToolDescriptors').mockResolvedValue({ ok: true, tools });
    const other = { chatId: 'other', subChatId: 'other-1', projectPath: '/work' };
    expect(await inAuto('reply', other)).toEqual({ allowed: null });
    expect(await inAuto('search')).toEqual({ allowed: null });
    const sending = inAuto('reply', helperOf('home', 'cursor'));
    await shown();
    answer(true);
    expect(await sending).toEqual({ allowed: true });
  });

  it('is for the owner to allow when the service does not say what it does', async () => {
    vi.spyOn(probe, 'fetchMcpToolDescriptors').mockRejectedValue(new Error('offline'));
    expect(await asked('search')).toBe('show');
  });
});
