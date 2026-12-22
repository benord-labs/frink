import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AGENT_RUNTIMES,
  AI_PROVIDERS,
  type AgentRuntime,
} from '../../../../../shared/lib/ai-providers';
import { __resetSessionsForTest } from '../../claude-session-registry';
import { APPROVAL_SCENARIOS } from './approvals';
import {
  CANARY_GAPS,
  CANARY_PROVIDERS,
  CANARY_ROWS,
  type CanaryRowId,
  EXPECTED_FAILURES,
  type RowId,
  type ScenarioId,
} from './baseline';
import { registerCapabilityRows } from './capabilities';
import { fakeCodexAppServers } from './codex-app-server';
import {
  drivenAs,
  type GridHarness,
  type Observed,
  runClaudeWakeBurst,
  runConformanceTurn,
  type TurnOptions,
  type TurnSetup,
} from './drive';
import {
  FRINK_TOOL,
  FRINK_TOOL_CALL,
  FRINK_TOOL_ERROR,
  FRINK_TOOL_FAILED,
  LIMIT_RESET_MS,
  LINKED_PROJECT,
  REPLY,
  RETRIED_TURN,
  type ScenarioFixtures,
  SIMPLE_TURN,
  USAGE_LIMIT,
  WORKTREE,
  WRITE_CARDS,
  WRITE_FILE,
  WRITE_PATH,
} from './fixtures';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { SESSION_SCENARIOS } from './sessions';
import { expectStagedNotLoadedReported, playStagedNotLoaded } from './staged-not-loaded';

type Check = (seen: Observed, runtime: AgentRuntime) => void | Promise<void>;

/** Runs as one row per runtime. Its precondition is its own test and never takes `fails`. */
export type Scenario = {
  id: ScenarioId;
  play: (h: GridHarness, runtime: AgentRuntime) => Promise<Observed>;
  /** The runtimes the scenario can happen on; every other cell is skipped with `otherwise`. */
  appliesTo?: { runtimes: readonly AgentRuntime[]; otherwise: string };
  precondition?: { name: string; check: Check };
  check: Check;
};

const LINK_NOTE = 'Projects linked to this chat';
/** The note a typed message's open editor file adds. */
const OPEN_FILE_NOTE = 'The user opened the file a.ts in the IDE.';
const PERSON: TurnSetup['delivery'] = { messageOrigin: { source: 'person', kind: 'message' } };

/** Plays one turn of each runtime's own fixture. */
const once =
  (fixtures: ScenarioFixtures, options?: TurnOptions): Scenario['play'] =>
  (h, runtime) =>
    runConformanceTurn(h, runtime, fixtures[runtime].turn, options);

function expectCleanReply(seen: Observed): void {
  const text = seen.chunks.flatMap((chunk) => (chunk.type === 'text-delta' ? [chunk.delta] : []));
  expect(text.join('')).toBe(REPLY);
  expect(seen.chunks).toContainEqual(expect.objectContaining({ type: 'finish' }));
  expect(seen.errors).toEqual([]);
  expect(seen.completed).toBe(true);
}

function expectWriteCard(seen: Observed, runtime: AgentRuntime): void {
  const card = WRITE_CARDS[runtime];
  expect(seen.chunks).toContainEqual({ type: 'tool-input-available', ...card });
  expect(seen.chunks).toContainEqual(
    expect.objectContaining({ type: 'tool-output-available', toolCallId: card.toolCallId }),
  );
}

/** A Frink tool call shows as its own card on every runtime, its text result intact. */
function expectFrinkToolCard(seen: Observed): void {
  const toolName = frinkToolPartName(FRINK_TOOL.tool);
  const cardIds = seen.chunks.flatMap((chunk) =>
    chunk.type === 'tool-input-available' && chunk.toolName === toolName ? [chunk.toolCallId] : [],
  );
  expect(cardIds).not.toEqual([]);
  const output = seen.chunks.find(
    (chunk) => chunk.type === 'tool-output-available' && cardIds.includes(chunk.toolCallId),
  );
  expect(JSON.stringify(output)).toContain(FRINK_TOOL.resultWord);
}

/** A Frink tool's isError result shows as a failed card on every runtime, with its reason. */
function expectFrinkToolErrorCard(seen: Observed): void {
  const toolName = frinkToolPartName(FRINK_TOOL.tool);
  const cardIds = seen.chunks.flatMap((chunk) =>
    chunk.type === 'tool-input-available' && chunk.toolName === toolName ? [chunk.toolCallId] : [],
  );
  const failed = seen.chunks.find(
    (chunk) => chunk.type === 'tool-output-error' && cardIds.includes(chunk.toolCallId),
  );
  expect(JSON.stringify(failed)).toContain(FRINK_TOOL_ERROR);
  const shownAsDone = seen.chunks.some(
    (chunk) => chunk.type === 'tool-output-available' && cardIds.includes(chunk.toolCallId),
  );
  expect(shownAsDone).toBe(false);
}

/** A retried model call shows as a retry with its attempt count, and the turn still replies. */
function expectRetryShown(seen: Observed): void {
  expect(seen.chunks).toContainEqual({
    type: 'provider-retry',
    text: expect.stringMatching(/, trying again \(1 of \d+\)$/),
  });
  expectCleanReply(seen);
}

function expectFileChanged(seen: Observed): void {
  expect(seen.fileChanged).toContainEqual(
    expect.objectContaining({ filePath: WRITE_PATH, subChatId: seen.subChatId }),
  );
}

/** A plain reply that carries no link note. */
function expectPlainTurn(seen: Observed): void {
  expectCleanReply(seen);
  expect(seen.notes.join('\n')).not.toContain(LINK_NOTE);
}

function expectLinkNote(seen: Observed): void {
  const notes = seen.notes.join('\n');
  expect(notes).toContain(LINK_NOTE);
  expect(notes).toContain(`): ${LINKED_PROJECT.name} — ${LINKED_PROJECT.path}.`);
}

/** The agent's folder is the worktree, not the main checkout its permissions are judged against. */
function expectWorktreeLinkNote(seen: Observed): void {
  expectLinkNote(seen);
  expect(seen.notes.join('\n')).toContain(`your working folder stays ${WORKTREE.path})`);
}

/** The typed message's own note rides too, after the link note, so Claude's cap cuts it first. */
function expectLinkNoteFirst(seen: Observed): void {
  expectLinkNote(seen);
  const notes = seen.notes.join('\n');
  expect(notes).toContain(OPEN_FILE_NOTE);
  expect(notes.indexOf(LINK_NOTE)).toBeLessThan(notes.indexOf(OPEN_FILE_NOTE));
}

/** A runtime without Debug refuses the turn before replying, so its precondition is only that it got it. */
function expectDebugTurnRan(seen: Observed, runtime: AgentRuntime): void {
  if (AI_PROVIDERS[drivenAs(runtime)].capabilities.features.debug) expectCleanReply(seen);
  else expect(seen.inputs).toHaveLength(1);
}

/** The adapter's usage-limit signal says when the plan resets, which is all a wait reads. */
function expectLimitReset(seen: Observed): void {
  const debugInfo = { category: 'RATE_LIMIT_SDK', resetsAt: LIMIT_RESET_MS };
  expect(seen.chunks).toContainEqual(expect.objectContaining({ type: 'error', debugInfo }));
}

function expectDebugSession(seen: Observed): void {
  expect(seen.debugSessions).toBe(1);
}

const SCENARIOS: Scenario[] = [
  { id: 'simple-turn', play: once(SIMPLE_TURN), check: expectPlainTurn },
  {
    id: 'write-file-changed',
    play: once(WRITE_FILE),
    precondition: { name: 'the write card reached the stream', check: expectWriteCard },
    check: expectFileChanged,
  },
  {
    id: 'write-in-wake-burst',
    appliesTo: {
      runtimes: ['claude'],
      otherwise: 'Only Claude keeps its CLI open between turns for background work.',
    },
    play: (h) => runClaudeWakeBurst(h, WRITE_FILE.claude.turn),
    precondition: { name: 'the write card reached the stream', check: expectWriteCard },
    check: expectFileChanged,
  },
  {
    id: 'debug-session',
    play: once(SIMPLE_TURN, { mode: 'debug' }),
    precondition: { name: 'the turn ran', check: expectDebugTurnRan },
    check: expectDebugSession,
  },
  {
    id: 'staged-vs-loaded',
    appliesTo: {
      runtimes: ['claude', 'codex', 'acp'],
      otherwise: 'Frink stages no agents, MCP servers, plugins or skills into this runtime yet.',
    },
    play: playStagedNotLoaded,
    precondition: { name: 'the reply is unchanged by the mismatch', check: expectCleanReply },
    check: expectStagedNotLoadedReported,
  },
  {
    id: 'linked-projects-note',
    // A flow's message in a worktree chat: the note is Frink's own, so it rides turns no person
    // typed too, and it names the folder the agent works in.
    play: once(SIMPLE_TURN, {
      worktree: WORKTREE,
      links: [LINKED_PROJECT],
      delivery: { messageOrigin: { source: 'flow', kind: 'message' } },
    }),
    check: expectWorktreeLinkNote,
  },
  {
    id: 'linked-projects-typed',
    play: once(SIMPLE_TURN, {
      links: [LINKED_PROJECT],
      message: '@[file:editor:a.ts] go',
      delivery: PERSON,
    }),
    check: expectLinkNoteFirst,
  },
  {
    id: 'linked-projects-compact',
    // A `/compact` goes out bare, so no note becomes its summary instructions.
    play: once(SIMPLE_TURN, { links: [LINKED_PROJECT], message: '/compact', delivery: PERSON }),
    check: expectPlainTurn,
  },
  { id: 'frink-tool-card', play: once(FRINK_TOOL_CALL), check: expectFrinkToolCard },
  {
    id: 'frink-tool-error-card',
    play: once(FRINK_TOOL_FAILED),
    check: expectFrinkToolErrorCard,
  },
  {
    id: 'provider-retry',
    appliesTo: {
      runtimes: ['claude', 'codex'],
      otherwise:
        'Its SDK sends no notice while it retries a model call (Copilot ends the turn with the error).',
    },
    play: once(RETRIED_TURN),
    check: expectRetryShown,
  },
  {
    id: 'usage-limit-reset',
    appliesTo: {
      runtimes: ['claude', 'codex'],
      otherwise: 'No usage limit, or no time it resets, reaches Frink from this agent.',
    },
    // SAFETY: appliesTo plays this only on the runtimes USAGE_LIMIT has a turn for.
    play: (h, runtime) =>
      runConformanceTurn(h, runtime, USAGE_LIMIT[runtime as keyof typeof USAGE_LIMIT]),
    check: expectLimitReset,
  },
  ...SESSION_SCENARIOS,
  ...APPROVAL_SCENARIOS,
];

function registerRow(h: GridHarness, scenario: Scenario, runtime: AgentRuntime): void {
  const row: RowId = `${scenario.id} x ${runtime}`;
  if (scenario.appliesTo && !scenario.appliesTo.runtimes.includes(runtime)) {
    it.skip(`conformance: ${row} (n/a: ${scenario.appliesTo.otherwise})`);
    return;
  }
  const run = () => scenario.play(h, runtime);
  const { precondition } = scenario;
  if (precondition) {
    it(`conformance: ${row} (precondition: ${precondition.name})`, async () => {
      await precondition.check(await run(), runtime);
    });
  }
  it(`conformance: ${row}`, { fails: row in EXPECTED_FAILURES }, async () => {
    await scenario.check(await run(), runtime);
  });
}

/** The scenario x runtime parity grid, each row run through handleRemoteExecute.
 * Registered from executor.test.ts, whose module mocks it relies on. */
export function registerConformanceTests(h: GridHarness): void {
  describe('conformance grid: every scenario on every runtime', () => {
    beforeEach(fakeCodexAppServers);
    afterEach(() => __resetSessionsForTest());
    for (const scenario of SCENARIOS) {
      for (const runtime of AGENT_RUNTIMES) registerRow(h, scenario, runtime);
    }
    registerCapabilityRows(h, SCENARIOS);
  });
  registerCanaryGapRows();
}

/** A canary gap is listed exactly when its capability cell is `none`, so a downgrade needs a cause.
 * The real-binary canaries run in their providers' own suites. */
function registerCanaryGapRows(): void {
  it('conformance: canary gaps match the capability rows', () => {
    const mismatched = CANARY_PROVIDERS.flatMap((id) =>
      CANARY_ROWS.flatMap((row) => {
        const rowId: CanaryRowId = `${row} x ${id}`;
        if (row === 'instructions (project)') return [];
        const none = AI_PROVIDERS[id].capabilities.delivery[row] === 'none';
        const listed = rowId in CANARY_GAPS;
        return listed === none ? [] : [rowId];
      }),
    );
    expect(mismatched).toEqual([]);
  });
  it.todo('canary x cursor: needs a signed-in run');
  it.todo('canary x every provider on Windows: no Windows test run');
}
