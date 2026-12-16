// Opt-in real-workspace volume for perf runs (QA_VOLUME=1), sized from PR #597's measured workspace;
// every row is terminal, so the boot sweeps leave it alone and nothing runs.
import * as schema from '../../../src/main/lib/db/schema';
import { FIXTURE_ACCOUNT_ID, FIXTURE_PROJECT_ID, T0, seedTranscript, type SqliteDb } from './base';
import { syntheticTranscript } from './synthetic-transcript';

export type VolumeOptions = {
  chats: number;
  flows: number;
  flowRuns: number;
  nodeRunsPerRun: number;
  /** Approximate bytes of each task's `result` JSON. */
  taskResultBytes: number;
  longTranscriptMessages: number;
};

export const WORKSPACE_VOLUME: VolumeOptions = {
  chats: 345,
  flows: 20,
  flowRuns: 1_700,
  nodeRunsPerRun: 12,
  taskResultBytes: 7_000,
  longTranscriptMessages: 320,
};

export const VOLUME_LONG_CHAT_ID = 'qa-volume-chat-long';
export const VOLUME_LONG_SUB_CHAT_ID = 'qa-volume-subchat-long';
export const VOLUME_LONG_CHAT_NAME = '320-message transcript';

/** One run in ten failed and one cancelled, as [task status, run status]. */
function outcome(index: number): readonly [string, string] {
  if (index % 10 === 8) return ['failed', 'failed'];
  if (index % 10 === 9) return ['cancelled', 'cancelled'];
  return ['done', 'completed'];
}
const BATCH = 500;

function insertBatched<T>(rows: T[], insert: (batch: T[]) => void): void {
  for (let i = 0; i < rows.length; i += BATCH) insert(rows.slice(i, i + BATCH));
}

const at = (index: number) => new Date(T0.getTime() + index * 60_000);

function seedVolumeChats(db: SqliteDb, projectPath: string, options: VolumeOptions): void {
  const chats = Array.from({ length: options.chats }, (_, i) => ({
    id: `qa-volume-chat-${i}`,
    name: `Volume chat ${i}`,
    projectId: FIXTURE_PROJECT_ID,
    // A chat with no login refuses to send; the perf scenarios stream in these chats.
    accountId: FIXTURE_ACCOUNT_ID,
    createdAt: at(i),
    updatedAt: at(i),
  }));
  insertBatched(chats, (batch) => db.insert(schema.chats).values(batch).run());
  insertBatched(
    chats.map((chat) => ({
      id: chat.id.replace('chat', 'subchat'),
      name: chat.name,
      chatId: chat.id,
      mode: 'agent',
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    })),
    (batch) => db.insert(schema.subChats).values(batch).run(),
  );
  db.insert(schema.chats)
    .values({
      id: VOLUME_LONG_CHAT_ID,
      name: VOLUME_LONG_CHAT_NAME,
      projectId: FIXTURE_PROJECT_ID,
      accountId: FIXTURE_ACCOUNT_ID,
      // A worktree gives the chat its diff panel; the checkout under test has changes to show.
      worktreePath: projectPath,
      // Newest, so its sidebar row is on screen for the chat-switch click.
      createdAt: at(options.chats),
      updatedAt: at(options.chats),
    })
    .run();
  db.insert(schema.subChats)
    .values({
      id: VOLUME_LONG_SUB_CHAT_ID,
      name: VOLUME_LONG_CHAT_NAME,
      chatId: VOLUME_LONG_CHAT_ID,
      mode: 'agent',
      createdAt: at(options.chats),
      updatedAt: at(options.chats),
    })
    .run();
  seedTranscript(
    db,
    VOLUME_LONG_SUB_CHAT_ID,
    syntheticTranscript({
      messages: options.longTranscriptMessages,
      bytesPerAssistantMessage: 4_000,
      seed: 11,
    }),
  );
}

function seedVolumeFlows(db: SqliteDb, options: VolumeOptions): void {
  const graph = {
    nodes: [
      { id: 'agent-1', blockType: 'agent', label: 'Agent', config: {}, position: { x: 0, y: 0 } },
    ],
    edges: [],
    settings: {},
  };
  for (let f = 0; f < options.flows; f += 1) {
    db.insert(schema.flows)
      .values({
        id: `qa-volume-flow-${f}`,
        projectId: FIXTURE_PROJECT_ID,
        name: `Volume flow ${f}`,
        createdAt: T0,
        updatedAt: T0,
      })
      .run();
    db.insert(schema.flowVersions)
      .values({
        id: `qa-volume-flow-${f}-v1`,
        flowId: `qa-volume-flow-${f}`,
        versionNumber: 1,
        graph,
        createdAt: T0,
      })
      .run();
  }
  const padding = 'x'.repeat(Math.max(0, options.taskResultBytes - 200));
  const runs = Array.from({ length: options.flowRuns }, (_, r) => ({
    id: `qa-volume-run-${r}`,
    index: r,
    taskStatus: outcome(r)[0],
    status: outcome(r)[1],
    at: at(r),
    version: `qa-volume-flow-${r % options.flows}-v1`,
  }));
  insertBatched(runs, (batch) =>
    db
      .insert(schema.flowRuns)
      .values(
        batch.map((run) => ({
          id: run.id,
          flowVersionId: run.version,
          status: run.status,
          triggerContext: {},
          createdAt: run.at,
          completedAt: run.at,
        })),
      )
      .run(),
  );
  insertBatched(runs, (batch) =>
    db
      .insert(schema.tasks)
      .values(
        batch.map((run) => ({
          id: `${run.id}-task`,
          projectId: FIXTURE_PROJECT_ID,
          description: `Volume flow task ${run.index}`,
          source: 'flow',
          status: run.taskStatus,
          executionTarget: 'local',
          flowRunId: run.id,
          result: {
            agentSignal: { state: 'done', summary: 'Volume task finished.', details: padding },
          },
          createdAt: run.at,
          completedAt: run.at,
        })),
      )
      .run(),
  );
  const nodeRuns = runs.flatMap((run) =>
    Array.from({ length: options.nodeRunsPerRun }, (_, n) => ({
      id: `${run.id}-node-${n}`,
      flowRunId: run.id,
      nodeId: `agent-${n}`,
      blockType: 'agent',
      status: 'completed',
      nodeOutput: { summary: 'done' },
      startedAt: run.at,
      completedAt: run.at,
    })),
  );
  insertBatched(nodeRuns, (batch) => db.insert(schema.nodeRuns).values(batch).run());
}

/** Adds the volume rows on top of an already-seeded default workspace. */
export function seedVolumeFixture(
  db: SqliteDb,
  projectPath: string,
  options: VolumeOptions = WORKSPACE_VOLUME,
): void {
  seedVolumeChats(db, projectPath, options);
  seedVolumeFlows(db, options);
}

type VolumePaths = { db: string; projectPath: string };

/** The CLI's two positional paths; a missing or empty one is refused, never opened. */
export function volumePaths([db, projectPath]: readonly string[]): VolumePaths {
  if (!db || !projectPath)
    throw new Error('usage: bun scripts/qa/fixtures/volume.ts <agents.db> <project-path>');
  return { db, projectPath };
}

type SqliteHandle = {
  exec(sql: string): void;
  transaction(fn: () => void): () => void;
  close(): void;
};

/** The CLI's work, with bun's `Database` and `drizzle` passed in so a test can drive it. */
export function runVolumeCli<H extends SqliteHandle>(
  args: readonly string[],
  Database: new (path: string) => H,
  drizzle: (handle: H, config: { schema: typeof schema }) => SqliteDb,
): void {
  const { db, projectPath } = volumePaths(args);
  const sqlite = new Database(db);
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.transaction(() => seedVolumeFixture(drizzle(sqlite, { schema }), projectPath))();
  sqlite.close();
}

// `bun scripts/qa/fixtures/volume.ts <agents.db> <project-path>`, after seed-db.ts, which
// has already migrated the DB. seed.sh runs it under QA_VOLUME=1.
if (import.meta.main) {
  const { Database } = await import('bun:sqlite');
  const { drizzle } = await import('drizzle-orm/bun-sqlite');
  runVolumeCli(process.argv.slice(2), Database, drizzle);
  console.log('seed: perf volume added');
}
