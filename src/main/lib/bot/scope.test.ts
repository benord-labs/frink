import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  botServers,
  botSpawnOptions,
  installBotNavigation,
  judgeBotSite,
  judgeBotTool,
  openBotScope,
  resetBotScopesForTests,
  takeBlockedNote,
} from './scope';
import type { BotJobApp } from '../db/schema/bot-jobs';

const SHOP = 'https://shop.example';

afterEach(resetBotScopesForTests);

function open(apps: BotJobApp[] = [{ appId: 'stockroom', tools: ['get_phone'] }]) {
  return openBotScope({
    chatId: 'chat',
    subChatId: 'tab',
    systemPrompt: 'You are the bot.',
    apps,
    sites: new Set([SHOP]),
    files: new Set(),
  });
}

const allows = (tool: string) => judgeBotTool('tab', tool)?.allowed;

describe('judgeBotTool', () => {
  it('leaves every other chat alone', () => {
    open();
    expect(judgeBotTool('another', 'Bash')).toBeUndefined();
  });

  it('allows the named tools, the browser and the two ways to end', () => {
    open();
    for (const tool of ['app_stockroom__get_phone', 'frink__browser_act', 'frink__bot_finish'])
      expect(allows(`mcp__${tool}`)).toBe(true);
  });

  it.each([
    'Bash',
    'Read',
    'Write',
    'Task',
    'Agent',
    'Skill',
    'WebSearch',
    'WebFetch',
    'ToolSearch',
    'AskUserQuestion',
    'ExitPlanMode',
    'mcp__app_stockroom__delete_phone',
    'mcp__app_diary__get_phone',
    'mcp__github__get_phone',
    'mcp__frink__browser_evaluate',
    'mcp__frink__frink_flows_run',
    'mcp__frink__requestSwitchProject',
    'mcp__frink__list_agents',
    'mcp__frink__ask_agent',
    'mcp__frink__check_agent',
    'mcp__frink__stop_agent',
    'browser_act',
  ])('refuses %s', (tool) => {
    open();
    expect(allows(tool)).toBe(false);
  });

  it("gives a routine every tool of its apps, and no other app's", () => {
    open([{ appId: 'stockroom', tools: null }]);
    expect(allows('mcp__app_stockroom__delete_phone')).toBe(true);
    expect(allows('mcp__app_stockroom-two__delete_phone')).toBe(false);
  });

  it('allows nothing once the job is over', () => {
    const scope = open();
    scope.outcome = { ok: true, nothingNew: false, note: null, summary: 'Done.' };
    expect(allows('mcp__frink__browser_act')).toBe(false);
    scope.outcome = null;
    scope.running = false;
    expect(allows('mcp__frink__browser_act')).toBe(false);
    expect(judgeBotSite(scope, SHOP).allowed).toBe(false);
  });
});

describe('what its process is started with', () => {
  it("connects the job's servers only, with their tools at hand", () => {
    const servers = { frink: { url: 'a' }, app_stockroom: { url: 'b' }, github: { url: 'c' } };
    expect(botServers('tab', servers)).toBe(servers);
    expect(botSpawnOptions('tab')).toEqual({});
    open();
    expect(botServers('tab', servers)).toEqual({
      frink: { url: 'a', alwaysLoad: true },
      app_stockroom: { url: 'b', alwaysLoad: true },
    });
    expect(botSpawnOptions('tab')).toMatchObject({
      tools: [],
      agents: {},
      settingSources: [],
      strictMcpConfig: true,
    });
  });
});

describe('where its pages may go', () => {
  function page() {
    const events = new EventEmitter();
    const nav = installBotNavigation(events, 'chat');
    const stopped = (kind: string, url: string, isMainFrame = true) => {
      const event = { url, isMainFrame, preventDefault: vi.fn() };
      events.emit(kind, event);
      return event.preventDefault.mock.calls.length > 0;
    };
    return { ...nav, stopped };
  }

  it.each(['will-navigate', 'will-frame-navigate', 'will-redirect'])(
    'stops a %s off the sites, and says so once',
    (kind) => {
      const { stopped } = page();
      open();
      expect(stopped(kind, `${SHOP}/sell`)).toBe(false);
      expect(takeBlockedNote('tab')).toBeNull();
      expect(stopped(kind, 'https://evil.example/?q=1')).toBe(true);
      expect(takeBlockedNote('tab')).toMatch('https://evil.example, which is not');
      expect(takeBlockedNote('tab')).toBeNull();
    },
  );

  it("lets other sites' frames load, but none of this computer's", () => {
    const { stopped } = page();
    open();
    expect(stopped('will-frame-navigate', 'https://cdn.example/widget', false)).toBe(false);
    expect(stopped('will-frame-navigate', 'http://localhost:3000/', false)).toBe(true);
    expect(stopped('will-frame-navigate', 'about:blank', false)).toBe(false);
  });

  it('opens new pages on its sites, and no windows', () => {
    const { mayOpen, mayOpenWindow } = page();
    open();
    expect(mayOpen(`${SHOP}/help`)).toBe(true);
    expect(mayOpen('https://evil.example/')).toBe(false);
    expect(mayOpenWindow()).toBe(false);
  });

  it('are free for any other chat, and while the owner signs in', () => {
    const { stopped, mayOpen, mayOpenWindow } = page();
    const isFree = () =>
      !stopped('will-navigate', 'https://accounts.example/') &&
      mayOpen('https://accounts.example/') &&
      mayOpenWindow();
    expect(isFree()).toBe(true);
    const scope = open();
    expect(isFree()).toBe(false);
    scope.running = false;
    expect(isFree()).toBe(true);
  });
});
