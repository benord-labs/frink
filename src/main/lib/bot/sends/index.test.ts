import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { subAgentHost } from '../../sub-agents/host';
import { saveAsksToSend } from './setting';
import { openBotScope } from '../scope';
import { answerHeld, askToSend, forgetSends, gateFor, SEND_TIMING } from '.';
import { type Sender, sendRule, withSendRule } from './rule';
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

  it('stops with the exact words in its question, and a yes lets just those go once', async () => {
    const scope = open(true);
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
    expect(await askToSend(TASK, letter('Friday?'))).toContain('bot_ask');
    expect(cards()).toEqual([]);
    expect(scope.held).toBe('To: desk@example.com\nPage: Mail\nButton: Send\n\nFriday?');
    answerHeld(TASK.subChatId, 'ok');
    expect(mayGo(TASK, letter('Monday?'))).toBe(false);
    expect(mayGo(TASK, letter('Friday?'))).toBe(true);
    expect(mayGo(TASK, letter('Friday?')), 'a second time').toBe(false);
  });

  it('sends nothing on any other answer', async () => {
    open(true);
    await askToSend(TASK, letter('Friday?'));
    answerHeld(TASK.subChatId, 'make it Monday');
    expect(mayGo(TASK, letter('Friday?'))).toBe(false);
    await askToSend(TASK, letter('Monday?'));
    answerHeld(TASK.subChatId, 'no');
    expect(mayGo(TASK, letter('Monday?'))).toBe(false);
  });

  it('takes no later yes for words that went with no question', async () => {
    open(true);
    await askToSend(TASK, letter('Friday?'));
    answerHeld(TASK.subChatId, null);
    answerHeld(TASK.subChatId, 'yes');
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
  });

  it.each([true, false])(
    'lets the bot hear of it again after five late answers: %s',
    async (yes) => {
      const { id, chatId, subChatId } = seedSubAgent(
        db,
        'home',
        { provider: 'codex' },
        { wakes: 5 },
      );
      const other = seedSubAgent(db, 'other', { provider: 'codex' }, { wakes: 5 });
      await askToSend({ chatId, subChatId, projectPath: '/work' }, letter('Friday?'));
      await shown();
      expect(getSubAgent(db, id)?.wakes).toBe(5);
      answer(yes);
      await vi.waitFor(() => expect(woken).toHaveLength(1));
      expect(getSubAgent(db, id)?.wakes).toBe(0);
      expect(getSubAgent(db, other.id)?.wakes).toBe(5);
    },
  );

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
