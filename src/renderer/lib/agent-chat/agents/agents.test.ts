import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';
import type {
  AgentActivity,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';
import type { WakeHoldItem } from '../../../../shared/types/wake-hold';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
} from '../../stores/active-transport-registry';
import {
  AGENT_HOMES,
  type AgentRow,
  type AgentSections,
  agentTabOf,
  agentTabs,
  ancestors,
  buildAgentSections,
  commandLines,
  findRow,
  groupRows,
  hiveRows,
  phaseMeta,
  rowKey,
  workflowProgress,
  workflowRail,
} from './agent-rows';
import { chatAgentTabsAtomFamily } from './agents-atoms';
import { displayState, MAYBE_STUCK_AFTER_MS, QUIET_AFTER_MS } from './display-state';
import { avatarSeed } from './avatar';
import {
  agentTitle,
  distinctLine,
  repeatsTitle,
  elapsedLabel,
  formatSpan,
  nowLine,
  previewText,
  roleLabel,
} from './now-line';
import { statusLine } from './status-line';

const MIN = 60_000;
const NOW = 100 * MIN;

const agent = (extra: Partial<AgentActivity> = {}): AgentActivity => ({
  id: 'a1',
  depth: 0,
  kind: 'agent',
  status: 'running',
  title: 'Explore the auth module',
  startedAt: NOW - 20 * MIN,
  lastActivityAt: NOW,
  tool: null,
  lastStep: { name: 'Read', input: { file_path: 'a.ts' } },
  ...extra,
});

const describe_ = (step: AgentActivityStep) =>
  `${step.name}${step.input.file_path ? ` ${step.input.file_path}` : ''}`;

const line = (entry: AgentActivity, command?: string) =>
  nowLine(entry, displayState(entry, { now: NOW }), NOW, describe_, command)?.text ?? null;

describe('display state', () => {
  it('calls a silent agent with nothing in flight "may be stuck" only after ten minutes', () => {
    expect(displayState(agent({ lastActivityAt: NOW - QUIET_AFTER_MS }), { now: NOW })).toBe(
      'working',
    );
    expect(displayState(agent({ lastActivityAt: NOW - MAYBE_STUCK_AFTER_MS }), { now: NOW })).toBe(
      'maybe-stuck',
    );
  });

  it('never calls an agent stuck while a tool runs, however long', () => {
    const longBuild = agent({
      lastActivityAt: NOW - 90 * MIN,
      tool: { name: 'Bash', input: {}, since: NOW - 90 * MIN, lastBeatAt: NOW },
    });
    expect(displayState(longBuild, { now: NOW })).toBe('working');
  });

  it('keeps workflow agents and commands neutral, and maps settled statuses', () => {
    const quiet = { lastActivityAt: NOW - 60 * MIN };
    expect(displayState(agent({ ...quiet, kind: 'workflow-agent' }), { now: NOW })).toBe('working');
    expect(displayState(agent({ ...quiet, kind: 'command' }), { now: NOW })).toBe('working');
    expect(displayState(agent({ status: 'queued' }), { now: NOW })).toBe('up-next');
    expect(displayState(agent({ lastStep: undefined }), { now: NOW })).toBe('starting');
    expect(displayState(agent({ waitingOnYou: true }), { now: NOW })).toBe('needs-you');
    expect(displayState(agent({ waitingOnYou: true, status: 'done' }), { now: NOW })).toBe('done');
  });
});

describe('now line', () => {
  it('says which step waits for the user’s OK, in amber', () => {
    const waiting = agent({
      waitingOnYou: true,
      tool: { name: 'Read', input: { file_path: '/repo/.env' }, since: NOW },
    });
    expect(nowLine(waiting, 'needs-you', NOW, (step) => `Reading ${step.input.file_path}`)).toEqual(
      {
        text: 'Needs your OK: Reading /repo/.env',
        tone: 'attention',
      },
    );
  });

  it('prefers a fresh summary, then the step in flight with its age, then the last step', () => {
    expect(line(agent({ summary: { text: 'Checking the refresh logic', at: NOW - 30_000 } }))).toBe(
      'Checking the refresh logic',
    );
    expect(
      line(
        agent({
          summary: { text: 'old', at: NOW - 5 * MIN },
          tool: { name: 'Read', input: { file_path: 'b.ts' }, since: NOW - 14 * MIN },
        }),
      ),
    ).toBe('Read b.ts · 14m');
    expect(line(agent())).toBe('Read a.ts');
  });

  it('says when an agent has gone quiet, and flags "may be stuck" in amber', () => {
    expect(line(agent({ lastActivityAt: NOW - 4 * MIN }))).toBe(
      'Quiet for 4m · last step: Read a.ts',
    );
    const stuck = agent({ lastActivityAt: NOW - 12 * MIN });
    expect(nowLine(stuck, 'maybe-stuck', NOW, describe_)).toEqual({
      text: 'Quiet for 12m · may be stuck',
      tone: 'attention',
    });
  });

  it('reads outcomes plainly', () => {
    expect(line(agent({ status: 'failed', error: 'permission denied on db/\nstack…' }))).toBe(
      'Failed: permission denied on db/',
    );
    expect(line(agent({ status: 'done', result: '**Found three.** Recommends the first.' }))).toBe(
      'Found three.',
    );
    expect(line(agent({ status: 'stopped', endedAt: NOW - 18 * MIN }))).toBe('Stopped after 2m');
    expect(line(agent({ retry: { attempt: 2, max: 10 } }))).toBe(
      'Retrying after an error (2 of 10)',
    );
  });

  it('formats spans in minutes and cleans titles and roles', () => {
    expect([
      formatSpan(30_000),
      formatSpan(4 * MIN),
      formatSpan(72 * MIN),
      formatSpan(120 * MIN),
    ]).toEqual(['<1m', '4m', '1h 12m', '2h']);
    const member = agent({ title: 'critique:product', phase: { index: 1, title: 'Critique' } });
    expect(agentTitle(member)).toBe('product');
    expect(roleLabel(agent({ role: 'general-purpose' }))).toBeNull();
    expect(roleLabel(agent({ role: 'Explore' }))).toBe('Explore');
    expect(previewText('x'.repeat(400))).toHaveLength(280);
  });
});

const ids = (rows: readonly AgentRow[]) => rows.map((row) => row.entry.id);

describe('agent sections', () => {
  it('files each top-level item in its own tab with what it started, newest finished first; the main agent’s commands in none', () => {
    const entries = [
      agent({ id: 'parent' }),
      agent({ id: 'child', parentId: 'parent', depth: 1 }),
      agent({ id: 'its-cmd', kind: 'command', parentId: 'parent', depth: 1 }),
      agent({ id: 'old', status: 'done', endedAt: NOW - 10 * MIN }),
      agent({ id: 'new', status: 'failed', endedAt: NOW - MIN }),
      agent({ id: 'cmd', kind: 'command' }),
      agent({ id: 'wf', kind: 'workflow' }),
      agent({ id: 'm1', kind: 'workflow-agent', parentId: 'wf', depth: 1 }),
      agent({ id: 'asker', parentId: 'm1', depth: 2, waitingOnYou: true }),
    ];
    const sections = buildAgentSections([{ subChatId: 's1', agents: entries }], { now: NOW });
    expect(ids(sections.agents.working)).toEqual(['parent']);
    expect(ids(sections.agents.working[0]?.children ?? [])).toEqual(['child', 'its-cmd']);
    expect(ids(sections.agents.done)).toEqual(['new', 'old']);
    expect(ids(sections.chat.working)).toEqual(['cmd']);
    expect(ids(sections.workflows.needsYou)).toEqual(['wf']);
    expect(['its-cmd', 'asker', 'cmd'].map((id) => agentTabOf(entries, id))).toEqual([
      'agents',
      'workflows',
      null,
    ]);
    expect(Object.keys(agentTabs(sections))).toEqual(['agents', 'workflows']);
  });

  it('keeps a finished agent live while what it started still runs or asks', () => {
    const ended = { status: 'done' as const, endedAt: NOW - MIN };
    const sections = buildAgentSections(
      [
        {
          subChatId: 's1',
          agents: [
            agent({ id: 'p1', ...ended }),
            agent({ id: 'p1-cmd', kind: 'command', parentId: 'p1', depth: 1 }),
            agent({ id: 'p2', ...ended }),
            agent({ id: 'p2-ask', parentId: 'p2', depth: 1, waitingOnYou: true }),
          ],
        },
      ],
      { now: NOW },
    );
    expect(ids(sections.agents.working)).toEqual(['p1']);
    expect(ids(sections.agents.needsYou)).toEqual(['p2']);
    expect(agentTabs(sections).agents).toMatchObject({ live: 2, needsYou: true });
  });

  it('labels a workflow’s current phase instead of a bare fraction', () => {
    const member = (id: string, status: AgentActivity['status'], phase: number) =>
      agent({
        id,
        kind: 'workflow-agent',
        parentId: 'wf',
        status,
        phase: { index: phase, title: phase === 1 ? 'Critique' : 'Summary' },
      });
    const sections = buildAgentSections(
      [
        {
          subChatId: 's1',
          agents: [
            agent({ id: 'wf', kind: 'workflow', title: 'provider-switch-critique' }),
            member('m1', 'running', 1),
            member('m2', 'done', 1),
            member('m3', 'queued', 2),
          ],
        },
      ],
      { now: NOW },
    );
    const workflow = sections.workflows.working[0];
    expect(workflow && workflowProgress(workflow)?.text).toBe('Critique · 1 of 2 done');
  });
});

const sectionsOf = (agents: AgentActivity[], hold: WakeHoldItem[] = []) =>
  buildAgentSections([{ subChatId: 's1', agents, commands: commandLines({ waitingOn: hold }) }], {
    now: NOW,
  });

const status = (agents: AgentActivity[], items: WakeHoldItem[] = []) =>
  statusLine(sectionsOf(agents, items), items, NOW, describe_);

const rowsOf = (sections: AgentSections) =>
  AGENT_HOMES.flatMap((home) => groupRows(sections[home]));

const rowOf = (sections: AgentSections, id: string): AgentRow => {
  const row = findRow(rowsOf(sections), { subChatId: 's1', id });
  if (!row) throw new Error(`no row ${id}`);
  return row;
};

const member = (
  id: string,
  status: AgentActivity['status'],
  index: number,
  extra: Partial<AgentActivity> = {},
) =>
  agent({
    id,
    kind: 'workflow-agent',
    parentId: 'wf',
    depth: 1,
    status,
    title: id,
    phase: { index, title: `Phase ${index}` },
    ...extra,
  });

describe('avatars and lines', () => {
  it('keeps an agent’s avatar with its chat card, and a workflow agent’s with its place', () => {
    expect(avatarSeed(agent({ toolCallId: 'toolu_1' }))).toBe('toolu_1');
    expect(avatarSeed(agent())).toBe('a1');
    const place = { memberIndex: 2, toolCallId: 'toolu_2' };
    expect(avatarSeed(member('m1', 'failed', 1, place))).toBe('wf#2');
    expect(avatarSeed(member('m9', 'running', 1, place))).toBe('wf#2');
  });

  it('drops a second line that only repeats the title', () => {
    expect(distinctLine('Look in the changelog', 'look in the changelog and the lake…')).toBeNull();
    expect(distinctLine('Run the tests', 'Found two failures.')).toBe('Found two failures.');
    expect(distinctLine('', 'Found two failures.')).toBe('Found two failures.');
    expect(repeatsTitle('Review', 'Review: no issues found')).toBe(false);
    expect(repeatsTitle('Review', 'review.')).toBe(true);
  });

  it('shows a live command’s shell line, and words how agents and commands ended', () => {
    const command = agent({ kind: 'command', title: 'Wait until noon' });
    expect(line(command, 'sleep 1800')).toBe('$ sleep 1800');
    expect(line(command)).toBeNull();
    // A finished agent says so even with no words of its own, or none beyond its title.
    const finished = { status: 'done' as const, endedAt: NOW - 5 * MIN };
    expect(line(agent({ ...finished, result: 'Explore the auth module' }))).toBe('Done in 15m');
    expect(line(agent(finished))).toBe('Done in 15m');
    const failed = agent({
      status: 'failed',
      error: 'Explore the auth module',
      endedAt: NOW - 15 * MIN,
    });
    expect(line(failed)).toBe('Failed after 5m');
    expect(line(agent({ status: 'ended' }))).toBe('Ended when the chat’s session closed');
    expect(line({ ...command, status: 'ended' })).toBe('No longer running');
    expect(elapsedLabel(agent({ startedAt: NOW - 30_000 }), 'working', NOW)).toBeNull();
  });
});

describe('status line', () => {
  it('names one command by its description and shell line, and shows its card in the chat', () => {
    const command = agent({
      id: 'b1',
      kind: 'command',
      title: 'Wait until noon',
      toolCallId: 't1',
    });
    const hold = [
      { id: 'b1', label: 'Command', description: 'x', command: 'sleep 1800', stoppable: true },
    ];
    expect(status([command], hold)).toEqual({
      text: 'Wait until noon',
      detail: '$ sleep 1800 · 20m',
      tone: 'muted',
      actions: [{ noun: 'command', label: 'View command', card: 't1', subChatId: 's1' }],
    });
    // A command with no card to show gets no button.
    expect(status([{ ...command, toolCallId: undefined }], hold).actions).toEqual([]);
  });

  it('opens the agent that asks in its workflow’s tab, and counts several that ask by tab', () => {
    const workflow = agent({ id: 'wf', kind: 'workflow', title: 'review-pr' });
    const tool = { name: 'Read', input: { file_path: '.env' }, since: NOW };
    const asking = member('security', 'running', 1, { waitingOnYou: true, tool });
    expect(status([workflow, asking])).toMatchObject({
      text: 'Needs your OK: security',
      detail: 'Read .env',
      tone: 'attention',
      actions: [
        { tab: 'workflows', label: 'View agent', target: { subChatId: 's1', id: 'security' } },
      ],
    });
    const another = agent({ id: 'a2', waitingOnYou: true });
    expect(status([workflow, asking, another])).toMatchObject({
      text: '2 agents need your OK',
      actions: [
        { count: 1, label: 'agent' },
        { count: 1, label: 'workflow' },
      ],
    });
  });

  it('gives each tab the chat has items for its live count and what its tooltip says', () => {
    const store = createStore();
    store.set(agentChatIndexAtom, new Map([['s1', 'chat-1']]));
    const tabs = (agents: AgentActivity[]) => {
      store.set(agentActivityAtomFamily('s1'), agents);
      return store.get(chatAgentTabsAtomFamily('chat-1'));
    };
    // Commands the main agent left running show on their chat cards, so they open no tab.
    expect(tabs([agent({ kind: 'command' }), agent({ id: 'b', kind: 'command' })])).toEqual({});
    expect(tabs([agent({ waitingOnYou: true }), agent({ id: 'w', kind: 'workflow' })])).toEqual({
      agents: { live: 1, needsYou: true, hint: 'Needs your OK: Explore the auth module' },
      workflows: { live: 1, needsYou: false, hint: '1 running' },
    });
    expect(tabs([agent({ status: 'done', endedAt: NOW })]).agents).toEqual({
      live: 0,
      needsYou: false,
      hint: null,
    });
  });

  it('counts several per kind; a check-in only says when it wakes next, with nothing to open', () => {
    const many = [
      agent({ id: 'w', kind: 'workflow' }),
      agent(),
      agent({ id: 'a2' }),
      agent({ id: 'c', kind: 'command', toolCallId: 't1' }),
      agent({ id: 'c2', kind: 'command', toolCallId: 't2' }),
    ];
    const line = status(many);
    expect(line.text).toBe('Running');
    const opens = line.actions.map((action) => ('card' in action ? action.card : action.target));
    expect(line.actions.map(({ count, label }) => [count, label])).toEqual([
      [2, 'agents'],
      [1, 'workflow'],
      [2, 'commands'],
    ]);
    expect(opens).toEqual([null, null, 't1']);
    const at = new Date(2026, 11, 18, 12, 20).getTime();
    const wake = { id: 'k', label: 'Scheduled wake', description: 'x', stoppable: true };
    const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(at);
    expect(status([], [{ ...wake, nextRunAt: at, recurring: true }])).toEqual({
      text: `Checks in again at ${time} · repeats`,
      tone: 'muted',
      actions: [],
    });
  });
});

describe('workflow page', () => {
  it('orders each phase by urgency and says how far it got', () => {
    const sections = sectionsOf([
      agent({ id: 'wf', kind: 'workflow' }),
      member('d', 'done', 1, { endedAt: NOW - 2 * MIN }),
      member('f', 'failed', 1, { endedAt: NOW - 2 * MIN }),
      member('w', 'running', 1),
      member('q', 'queued', 2),
    ]);
    const rail = workflowRail(rowOf(sections, 'wf'));
    expect(rail.map((phase) => [phase.state, phase.members.map((m) => m.entry.id)])).toEqual([
      ['live', ['f', 'w', 'd']],
      ['up-next', ['q']],
    ]);
    expect(rail.map((phase) => phaseMeta(phase, NOW))).toEqual(['1 of 3 done · 20m', 'Up next']);

    const settled = sectionsOf([
      agent({ id: 'wf', kind: 'workflow', status: 'done', endedAt: NOW }),
      member('d', 'done', 1),
      member('f', 'failed', 2),
    ]);
    const ended = rowOf(settled, 'wf');
    expect(workflowRail(ended).map((phase) => phase.state)).toEqual(['done', 'failed']);
    expect(phaseMeta(workflowRail(ended)[0]!, NOW)).toBe('1 of 1 done · 20m');
    expect(workflowProgress(ended)).toEqual({ text: '2 phases · 2 agents', failed: 1 });
  });

  it('keeps rows under a hive for what needs a look, and folds the rest into one line', () => {
    const done = Array.from({ length: 9 }, (_, i) => member(`d${i}`, 'done', 1));
    const queued = [member('q1', 'queued', 1), member('q2', 'queued', 1)];
    const workflow = agent({ id: 'wf', kind: 'workflow' });
    const sections = sectionsOf([workflow, ...done, member('w', 'running', 1), ...queued]);
    const [phase] = workflowRail(rowOf(sections, 'wf'));
    expect(phase && hiveRows(phase)).toEqual({
      rows: [expect.objectContaining({ entry: expect.objectContaining({ id: 'w' }) })],
      rest: '+ 9 done · 2 up next',
    });
  });

  it('counts every agent a big phase folds away, those waiting for you first', () => {
    const waiting = Array.from({ length: 8 }, (_, i) =>
      member(`y${i}`, 'running', 1, { waitingOnYou: true }),
    );
    const sections = sectionsOf([agent({ id: 'wf', kind: 'workflow' }), ...waiting]);
    const [phase] = workflowRail(rowOf(sections, 'wf'));
    expect(phase && hiveRows(phase).rows).toHaveLength(6);
    expect(phase && hiveRows(phase).rest).toBe('+ 2 more need you');
  });

  it('follows an open workflow agent to the one that took its place, under its workflow', () => {
    const workflow = agent({ id: 'wf', kind: 'workflow' });
    const queued = sectionsOf([workflow, member('wf#3', 'queued', 1, { memberIndex: 3 })]);
    const key = rowKey(rowOf(queued, 'wf#3'));
    const started = sectionsOf([workflow, member('agent-9', 'running', 1, { memberIndex: 3 })]);
    const followed = findRow(rowsOf(started), key);
    expect(followed?.entry.id).toBe('agent-9');
    expect(followed && ids(ancestors(rowsOf(started), followed))).toEqual(['wf']);
  });
});
