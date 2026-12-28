import { describe, expect, it, vi } from 'vitest';
import { openBotScope, resetBotScopesForTests } from '../../bot/scope';
import {
  type BrowserGrantContext,
  type BrowserToolClass,
  forgetTurnGrants,
  gateBrowserGrant,
  type GrantGateDeps,
  mayReadOrigin,
  noteAutoReviewGaveUp,
  refuseInPlanMode,
} from './grant-gate';

type Verdict = Awaited<ReturnType<GrantGateDeps['validate']>>;

const ctx: BrowserGrantContext = {
  chatId: 'chat-1',
  subChatId: 'sub-1',
  projectPath: '/proj',
  mode: 'agent',
};

/** The rule pass (deferred ask) answers `rules`; a card, if opened, answers `card`. */
function deps(rules: Verdict, card: Verdict = { allowed: true }) {
  const validate = vi.fn<GrantGateDeps['validate']>(async (...args) => (args[8] ? rules : card));
  return { validate };
}

describe('gateBrowserGrant', () => {
  it('refuses without a live turn', async () => {
    const d = deps({ allowed: true });
    expect(await gateBrowserGrant(null, 'site', 'http://localhost:3000', d)).toMatchObject({
      allowed: false,
    });
    expect(d.validate).not.toHaveBeenCalled();
  });

  it('allows loopback without consulting rules, even with no project', async () => {
    const d = deps({ allowed: false, message: 'denied' });
    const noProject = { ...ctx, projectPath: undefined };
    expect(await gateBrowserGrant(noProject, 'script', 'http://127.0.0.1:5173/app', d)).toEqual({
      allowed: true,
      via: 'loopback',
    });
    expect(d.validate).not.toHaveBeenCalled();
  });

  it('refuses other sites when the chat has no folder, instead of allowing them unchecked', async () => {
    const d = deps({ allowed: true });
    const result = await gateBrowserGrant(
      { ...ctx, projectPath: undefined },
      'site',
      'https://github.com',
      d,
    );
    expect(result).toMatchObject({
      allowed: false,
      message: expect.stringContaining('github.com'),
    });
    expect(d.validate).not.toHaveBeenCalled();
  });

  it('refuses non-web addresses', async () => {
    const d = deps({ allowed: true });
    expect(await gateBrowserGrant(ctx, 'site', 'file:///etc/hosts', d)).toMatchObject({
      allowed: false,
    });
  });

  it('checks the canonical origin under the site or script rule tool', async () => {
    const d = deps({ allowed: true });
    expect(await gateBrowserGrant(ctx, 'script', 'https://GitHub.com/a?b', d)).toEqual({
      allowed: true,
      via: 'rule',
    });
    const [tool, input, projectPath, , , , , , deferAsk] = d.validate.mock.calls[0] ?? [];
    expect({ tool, input, projectPath, deferAsk }).toEqual({
      tool: 'BrowserEval',
      input: { url: 'https://github.com' },
      projectPath: '/proj',
      deferAsk: true,
    });
  });

  it('returns a deny rule without opening a card', async () => {
    const d = deps({ allowed: false, message: 'Blocked by a rule' });
    expect(await gateBrowserGrant(ctx, 'site', 'https://github.com', d)).toEqual({
      allowed: false,
      message: 'Blocked by a rule',
    });
    expect(d.validate).toHaveBeenCalledTimes(1);
  });

  it('opens the card with Auto review off when no rule decides, and reports the person allowed it', async () => {
    const d = deps({ allowed: null }, { allowed: true });
    expect(await gateBrowserGrant(ctx, 'site', 'https://github.com', d)).toEqual({
      allowed: true,
      via: 'user',
    });
    expect(d.validate).toHaveBeenCalledTimes(2);
    expect(d.validate.mock.calls[1]?.[8]).toBe(false);
  });

  it('passes the person’s refusal on', async () => {
    const d = deps({ allowed: null }, { allowed: false, message: 'User denied permission' });
    expect(await gateBrowserGrant(ctx, 'site', 'https://github.com', d)).toEqual({
      allowed: false,
      message: 'User denied permission',
    });
  });

  it('refuses at once on a Flow run with no saved grant, and never opens a card', async () => {
    const d = deps({ allowed: null });
    const flow = { ...ctx, isFlowDrivenTurn: true };
    const result = await gateBrowserGrant(flow, 'site', 'https://github.com', d);
    expect(result).toMatchObject({
      allowed: false,
      message: expect.stringContaining('Ask the user to allow the agent to use github.com'),
    });
    expect(d.validate).toHaveBeenCalledTimes(1);
  });

  it('lets a Flow run use a site its project already allows', async () => {
    const d = deps({ allowed: true });
    expect(
      await gateBrowserGrant({ ...ctx, isFlowDrivenTurn: true }, 'site', 'https://github.com', d),
    ).toEqual({
      allowed: true,
      via: 'rule',
    });
  });
});

describe('"Allow this time"', () => {
  it('lasts for the rest of the execution, for that kind of grant only, then asks again', async () => {
    const d = deps({ allowed: null }, { allowed: true });
    const turn = { ...ctx, executionId: 'x-once' };
    expect(await mayReadOrigin(turn, 'https://example.com', d)).toBe(false);
    await gateBrowserGrant(turn, 'site', 'https://example.com/a', d);
    expect(await gateBrowserGrant(turn, 'site', 'https://example.com/b', d)).toEqual({
      allowed: true,
      via: 'user',
    });
    expect(await mayReadOrigin(turn, 'https://example.com', d)).toBe(true);
    const cards = () => d.validate.mock.calls.filter((call) => !call[8]).length;
    expect(cards()).toBe(1);

    await gateBrowserGrant(turn, 'script', 'https://example.com', d);
    expect(cards()).toBe(2);
    forgetTurnGrants('x-once');
    await gateBrowserGrant(turn, 'site', 'https://example.com', d);
    expect(cards()).toBe(3);
  });
});

describe('a slow answer to the browser card', () => {
  it('reports that the user has not answered, and the next call waits on the same card', async () => {
    let answer: (verdict: Verdict) => void = () => undefined;
    const card = new Promise<Verdict>((resolve) => {
      answer = resolve;
    });
    const validate = vi.fn<GrantGateDeps['validate']>(async (...args) =>
      args[8] ? { allowed: null } : card,
    );
    const slow = { validate, askWaitMs: 20 };

    const first = await gateBrowserGrant(ctx, 'site', 'https://example.com/a', slow);
    expect(first).toMatchObject({
      allowed: false,
      message: expect.stringContaining('not answered'),
    });

    const second = gateBrowserGrant(ctx, 'site', 'https://example.com/b', slow);
    answer({ allowed: true });
    expect(await second).toEqual({ allowed: true, via: 'user' });
    expect(validate.mock.calls.filter((call) => !call[8])).toHaveLength(1);
  });

  it('closes the card when the execution ends after the agent stopped waiting', async () => {
    const validate = vi.fn<GrantGateDeps['validate']>(async (...args) =>
      args[8] ? { allowed: null } : new Promise<Verdict>(() => undefined),
    );
    const turn = { ...ctx, subChatId: 'sub-ended', executionId: 'x-ended' };
    await gateBrowserGrant(turn, 'site', 'https://example.com', { validate, askWaitMs: 5 });
    const cardSignal = validate.mock.calls.find((call) => !call[8])?.[9];
    expect(cardSignal?.aborted).toBe(false);
    forgetTurnGrants('x-ended');
    expect(cardSignal?.aborted).toBe(true);
  });

  it('gives a later execution its own card when the one whose card it found ends', async () => {
    let cards = 0;
    const validate = vi.fn<GrantGateDeps['validate']>(async (...args) => {
      if (args[8]) return { allowed: null };
      cards += 1;
      if (cards > 1) return { allowed: true };
      // The first card stays open until its execution ends and closes it.
      return new Promise<Verdict>((resolve) =>
        args[9]?.addEventListener('abort', () => resolve({ allowed: null })),
      );
    });
    const first = { ...ctx, subChatId: 'sub-shared', executionId: 'x-first' };
    await gateBrowserGrant(first, 'site', 'https://example.com', { validate, askWaitMs: 5 });
    const next = { ...first, executionId: 'x-next' };
    const second = gateBrowserGrant(next, 'site', 'https://example.com', { validate });
    await new Promise((resolve) => setTimeout(resolve, 0));
    forgetTurnGrants('x-first');
    expect(await second).toEqual({ allowed: true, via: 'user' });
    forgetTurnGrants('x-next');
  });
});

describe('a Claude Auto turn', () => {
  const auto: BrowserGrantContext = {
    ...ctx,
    executionId: 'exec-auto',
    autoReviewTools: true,
    runtime: 'claude',
  };
  const noRule: Verdict = { allowed: null };

  it('allows a new site with no card, for the rest of the turn, reads included', async () => {
    const d = deps(noRule, { allowed: false, message: 'no card should open' });
    expect(await gateBrowserGrant(auto, 'site', 'https://www.youtube.com', d)).toEqual({
      allowed: true,
      via: 'auto',
    });
    expect(await mayReadOrigin(auto, 'https://www.youtube.com/watch', d)).toBe(true);
    expect(d.validate.mock.calls.every((call) => call[8] === true)).toBe(true);
    forgetTurnGrants('exec-auto');
  });

  it('runs code on a site without a card, and still obeys a deny rule', async () => {
    const denied = deps({ allowed: false, message: 'denied by rule' });
    expect(await gateBrowserGrant(auto, 'site', 'https://bank.example', denied)).toEqual({
      allowed: false,
      message: 'denied by rule',
    });
    expect(await gateBrowserGrant(auto, 'script', 'https://bank.example', denied)).toEqual({
      allowed: false,
      message: 'denied by rule',
    });
    const siteDenied = vi.fn<GrantGateDeps['validate']>(async (tool) =>
      tool === 'BrowserOrigin' ? { allowed: false, message: 'site denied' } : { allowed: true },
    );
    expect(
      await gateBrowserGrant(auto, 'script', 'https://bank.example', { validate: siteDenied }),
    ).toEqual({ allowed: false, message: 'site denied' });
    const script = deps(noRule);
    expect(await gateBrowserGrant(auto, 'script', 'https://www.youtube.com', script)).toEqual({
      allowed: true,
      via: 'auto',
    });
    forgetTurnGrants('exec-auto');
  });

  it('asks a person once the reviewer gave up, keeps that answer, and starts afresh next turn', async () => {
    const d = deps(noRule, { allowed: true });
    const visit = () => gateBrowserGrant(auto, 'site', 'https://www.youtube.com', d);
    expect(await visit()).toEqual({ allowed: true, via: 'auto' });
    noteAutoReviewGaveUp('exec-auto');
    expect(await visit()).toEqual({ allowed: true, via: 'user' });
    const cards = () => d.validate.mock.calls.filter((call) => call[8] === false).length;
    noteAutoReviewGaveUp('exec-auto');
    await visit();
    expect(cards()).toBe(1);
    forgetTurnGrants('exec-auto');
    expect(await visit()).toEqual({ allowed: true, via: 'auto' });
    forgetTurnGrants('exec-auto');
  });

  it('asks as before when another provider runs the turn', async () => {
    const codex = deps(noRule, { allowed: true });
    await gateBrowserGrant({ ...auto, runtime: 'codex' }, 'site', 'https://www.youtube.com', codex);
    expect(codex.validate.mock.calls.at(-1)?.[8]).toBe(false);
    forgetTurnGrants('exec-auto');
  });
});

describe('refuseInPlanMode', () => {
  const classes: BrowserToolClass[] = [
    'status',
    'read',
    'navigate',
    'act',
    'script',
    'upload',
    'clear',
  ];

  it('lets plan mode look and navigate but not act, run code, upload or clear data', () => {
    const refused = classes.filter((toolClass) => refuseInPlanMode({ mode: 'plan' }, toolClass));
    expect(refused).toEqual(['act', 'script', 'upload', 'clear']);
  });

  it('refuses nothing outside plan mode', () => {
    expect(classes.filter((toolClass) => refuseInPlanMode({ mode: 'agent' }, toolClass))).toEqual(
      [],
    );
  });
});

describe("the bot's turn", () => {
  it("uses its job's sites without asking, and no others, not even local ones", async () => {
    const d = deps({ allowed: true });
    openBotScope({
      chatId: 'chat-1',
      subChatId: 'sub-1',
      systemPrompt: '',
      apps: [],
      sites: new Set(['https://shop.example']),
      files: new Set(),
    });
    const site = (url: string) => gateBrowserGrant(ctx, 'site', url, d);
    expect(await site('https://shop.example/sell?id=1')).toEqual({ allowed: true, via: 'rule' });
    for (const url of ['https://m.shop.example', 'https://github.com', 'http://localhost:3000'])
      expect(await site(url)).toMatchObject({ allowed: false });
    expect(await mayReadOrigin(ctx, 'https://github.com', d)).toBe(false);
    const script = await gateBrowserGrant(ctx, 'script', 'https://shop.example', d);
    expect(script).toMatchObject({ allowed: false });
    expect(d.validate).not.toHaveBeenCalled();
    resetBotScopesForTests();
  });
});
