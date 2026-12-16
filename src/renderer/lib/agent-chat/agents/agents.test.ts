import { describe, expect, it } from 'vitest';
import type {
  AgentActivity,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';
import { buildAgentSections, liveSummary, workflowProgress } from './agent-rows';
import { displayState, MAYBE_STUCK_AFTER_MS, QUIET_AFTER_MS } from './display-state';
import { agentTitle, formatSpan, nowLine, previewText, roleLabel } from './now-line';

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

const line = (entry: AgentActivity) =>
  nowLine(entry, displayState(entry, { now: NOW }), NOW, describe_).text;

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
        text: 'Waiting for your OK: Reading /repo/.env',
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

describe('agent sections', () => {
  it('nests agents under the one that started them and files rows by state, newest finished first', () => {
    const sections = buildAgentSections(
      [
        {
          subChatId: 's1',
          agents: [
            agent({ id: 'parent' }),
            agent({ id: 'child', parentId: 'parent', depth: 1 }),
            agent({ id: 'old', status: 'done', endedAt: NOW - 10 * MIN }),
            agent({ id: 'new', status: 'failed', endedAt: NOW - MIN }),
            agent({ id: 'cmd', kind: 'command' }),
          ],
        },
      ],
      { now: NOW },
    );
    expect(sections.running.map((row) => row.entry.id)).toEqual(['parent']);
    expect(sections.running[0]?.children.map((row) => row.entry.id)).toEqual(['child']);
    expect(sections.commands.map((row) => row.entry.id)).toEqual(['cmd']);
    expect(sections.finished.map((row) => row.entry.id)).toEqual(['new', 'old']);
    expect(liveSummary(sections)).toBe('1 agent and 1 command');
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
    const workflow = sections.running[0];
    expect(workflow && workflowProgress(workflow)).toBe('Critique · 1 of 2 done');
  });
});
