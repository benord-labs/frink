import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  CopilotClient,
  CopilotClientOptions,
  CopilotSession,
  MessageOptions,
  Model,
  NamedProviderConfig,
  SessionEvent,
  SessionHooks,
} from '@microsoft/copilot-sdk';
import log from 'electron-log';
import { EFFORT_LABEL, modelRowFor } from '../../../../shared/lib/model-picker-label/groups';
import type { ClaudeSdkEffortLevel } from '../../../../shared/types/execution';
import type { UIMessageChunk } from '../../claude/types';
import type { FrinkToolsServer } from '../../mcp/runtime/frink-tools-server';
import { captureMainException } from '../../sentry/init';
import { ACTED_UNASKED_TEXT } from '../acp/acp-runner';
import { type AgentModel, rememberAgentModels, rememberedAgentModels } from '../agent-models';
import type { CodexApprovalCheck } from '../codex/codex-approvals';
import { createTurnStream, frameTurn } from '../turn-stream';
import { createCopilotEventState, mapCopilotEvent } from './copilot-events';
import { createCopilotGate } from './copilot-gate';
import {
  type CheckedSession,
  type CopilotSessionHost,
  copilotSessionOptions,
  MANAGED,
  managedLayerProblem,
  openCheckedSession,
  prepareConfigDirectory,
} from './copilot-session';
import type { CopilotTools } from './copilot-tools';

/** How long a client gets to stop on its own before it is force-stopped. */
const STOP_GRACE_MS = 1500;
/** How often a running turn checks that Copilot still answers. */
const PING_MS = 1000;
/** How long Copilot gets to list its models before the saved list stands in. */
const LIST_MODELS_MS = 3000;
/** How long a resumed session's history gets to arrive before the turn goes on without it. */
const HISTORY_MS = 3000;
// How the SDK's start error begins when Copilot speaks another protocol version than the SDK.
const PROTOCOL_MISMATCH = 'SDK protocol version mismatch';
const NEW_PROTOCOL =
  "This GitHub Copilot release talks to apps in a way Frink doesn't support yet.";
const SETTINGS_LOST =
  "GitHub Copilot stopped confirming Frink's safety settings, so Frink stopped it. Any steps shown above already ran.";
const COPILOT_STOPPED =
  'GitHub Copilot stopped unexpectedly, so this turn ended. Any steps shown above already ran.';

// The main agent is done, even while a command it left running waits; stopping the client ends it.
const TURN_ENDS = new Set<SessionEvent['type']>([
  'assistant.idle',
  'session.idle',
  'session.error',
]);

/** The parts of a Copilot session one turn uses. */
export type CopilotTurnSession = CheckedSession & {
  rpc: { options: CopilotSession['rpc']['options'] };
  sessionId: string;
  send(options: MessageOptions): Promise<string>;
  abort(): Promise<void>;
  getEvents(): Promise<SessionEvent[]>;
};

/** The parts of a Copilot client one turn uses. */
export type CopilotTurnClient = CopilotSessionHost<CopilotTurnSession> &
  Pick<CopilotClient, 'start' | 'stop' | 'forceStop' | 'listModels'> & {
    rpc: Pick<CopilotClient['rpc'], 'ping'>;
  };

type PreToolUseHandler = NonNullable<SessionHooks['onPreToolUse']>;

export type CopilotRunnerParams = {
  launch: {
    command: string;
    args: string[];
    env: Record<string, string>;
    configDirectory: string;
    tools: CopilotTools;
    versions: { floor: string; below: string };
  };
  cwd: string;
  prompt: string;
  /** Sent instead of `prompt` when the earlier session could not be continued. */
  freshSessionFallbackPrompt?: string;
  resumeSessionId?: string;
  /** The chat's picker id, such as `gpt-6/high`, checked against the models Copilot offers. */
  model?: string;
  mode?: 'plan';
  images?: { data: string; mimeType: string }[];
  abortController: AbortController;
  checkApproval: CodexApprovalCheck;
  /** Frink's own MCP server for this turn; left out when it did not start. */
  frinkTools?: FrinkToolsServer;
};

export type CopilotRunnerDeps = {
  createClient?: (options: CopilotClientOptions) => CopilotTurnClient;
  /** Admission tests only: a scripted local model. */
  provider?: NamedProviderConfig;
  /** Admission tests only: replaces Frink's answer to prove Copilot's own check holds alone. */
  gateWrapper?: (hook: PreToolUseHandler) => PreToolUseHandler;
  /** Tests only: how long Copilot gets to list its models. */
  listModelsMs?: number;
  /** Tests only: how long a resumed session's history gets to arrive. */
  historyMs?: number;
};

const liveClients = new Map<CopilotTurnClient, CopilotTurn>();

/** One row per model, or per effort where it offers a choice, so a saved effort outlives a new default. */
function modelRows(model: Model): AgentModel[] {
  const { id, name, capabilities, defaultReasoningEffort } = model;
  // A free plan's model comes with no supports block at all.
  const efforts = capabilities?.supports?.reasoningEffort ? model.supportedReasoningEfforts : [];
  const known = (efforts ?? []).filter((effort): effort is ClaudeSdkEffortLevel =>
    Object.hasOwn(EFFORT_LABEL, effort),
  );
  if (known.length === 0) return [{ id, name }];
  return known.map((effort) => ({
    id: `${id}/${effort}`,
    name,
    familyId: id,
    effort,
    detail: EFFORT_LABEL[effort],
    ...(effort === defaultReasoningEffort && { effortDefault: true }),
  }));
}

/** Copilot's models, saved for the picker whenever they arrive; none when it cannot list them. */
async function listAndSaveModels(client: CopilotTurnClient): Promise<AgentModel[]> {
  try {
    const rows = (await client.listModels()).flatMap(modelRows);
    rememberAgentModels('copilot', rows);
    return rows;
  } catch (error) {
    log.warn('[Copilot] Could not list models', error);
    return [];
  }
}

/** The models Copilot offers now; the saved list when it cannot say in time. */
async function offeredModels(client: CopilotTurnClient, waitMs: number): Promise<AgentModel[]> {
  // A late answer is still saved, so a slow listing refreshes the list for the next turn.
  const listing = listAndSaveModels(client);
  const rows = await Promise.race([listing, delay(waitMs, [], { ref: false })]);
  if (rows.length > 0) return rows;
  log.warn('[Copilot] Got no models in time; checking the saved list');
  return rememberedAgentModels('copilot');
}

/** The calls a resumed session's history started but never finished, or none if it can't be read. */
async function openToolCalls(session: CopilotTurnSession, waitMs: number): Promise<Set<string>> {
  try {
    const events = await Promise.race([session.getEvents(), delay(waitMs, null, { ref: false })]);
    if (!events) throw new Error('timed out');
    const open = new Set<string>();
    for (const event of events) {
      if (event.type === 'tool.execution_start') open.add(event.data.toolCallId);
      if (event.type === 'tool.execution_complete') open.delete(event.data.toolCallId);
    }
    return open;
  } catch (error) {
    log.warn("[Copilot] Couldn't read the resumed session's history", error);
    return new Set();
  }
}

type ModelChoice = { model?: string; reasoningEffort?: ClaudeSdkEffortLevel; refusal?: string };

/** The model and effort for a picker id, or the refusal for a model Copilot no longer offers. */
function chooseModel(rows: AgentModel[], picked: string | undefined): ModelChoice {
  if (!picked) return {};
  const { model, effort, offered, row } = modelRowFor(rows, picked);
  // With no list at all, the model goes to Copilot unchecked.
  if (rows.length === 0) return { model, reasoningEffort: effort };
  if (!offered) return { refusal: `GitHub Copilot no longer offers ${model}. Pick another model.` };
  return { model, reasoningEffort: row?.effort };
}

/** Signals a command's whole process group; false once nothing is left in it. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal);
  } catch {
    return false;
  }
}

/** Rejects unless Copilot answers; `client.ping()` would start a stopped Copilot again. */
async function pingRunning(client: CopilotTurnClient): Promise<void> {
  await client.rpc.ping({});
}

/** Stops the client, then ends what the turn's commands left running, even if it ignores that. */
async function closeClient(client: CopilotTurnClient, turn: CopilotTurn): Promise<void> {
  try {
    // Closing while an abort is still running can leave the stopped call unfinished in the history.
    const stopped = Promise.resolve(turn.aborting).then(() => client.stop());
    const tooSlow = [new Error('Copilot took too long to close')];
    const [failure] = await Promise.race([
      stopped,
      delay(STOP_GRACE_MS, tooSlow, { ref: false }),
    ]).catch((error: Error) => [error]);
    if (failure) {
      log.warn("[Copilot] Didn't close cleanly", failure);
      captureMainException(failure, { surface: 'copilot-close' });
      await client.forceStop();
    }
  } finally {
    await turn.endCommands();
    liveClients.delete(client);
  }
}

/** Stops every client still running, for when Frink quits. */
export async function disposeAllCopilotClients(): Promise<void> {
  await Promise.allSettled([...liveClients].map(([client, turn]) => closeClient(client, turn)));
}

function messageFor(params: CopilotRunnerParams, lostHistory: boolean): MessageOptions {
  const prompt = lostHistory ? (params.freshSessionFallbackPrompt ?? params.prompt) : params.prompt;
  const attachments = (params.images ?? []).map(
    ({ data, mimeType }): NonNullable<MessageOptions['attachments']>[number] => ({
      type: 'blob',
      data,
      mimeType,
    }),
  );
  return { prompt, attachments };
}

/** One turn's stream, gate and client, and the ways the turn can end. */
class CopilotTurn {
  readonly stream = createTurnStream();
  private readonly shown = createCopilotEventState();
  // Aborted once the turn takes no more answers, so a late hook call is refused.
  private readonly over = new AbortController();
  readonly gate: ReturnType<typeof createCopilotGate>;
  client?: CopilotTurnClient;
  session?: CopilotTurnSession;
  /** Settles once Copilot has taken a stop, or refused it. */
  aborting?: Promise<void>;
  // Where each command notes its own process group; removed once the turn's commands are ended.
  private readonly notesFolder = path.join(os.tmpdir(), `frink-copilot-${randomUUID()}`);
  // Emptied groups, never signalled again: their ids may be reused.
  private readonly endedGroups = new Set<number>();

  constructor(params: CopilotRunnerParams) {
    this.gate = createCopilotGate({
      cwd: params.cwd,
      tools: params.launch.tools,
      checkApproval: params.checkApproval,
      turnOver: this.over.signal,
      frinkTools: Boolean(params.frinkTools),
      plan: {
        configDirectory: params.launch.configDirectory,
        sessionId: () => this.session?.sessionId,
      },
    });
  }

  get isOver(): boolean {
    return this.over.signal.aborted;
  }

  end(): void {
    this.over.abort();
    this.stream.queue.finish();
  }

  /** Ends the turn with an error and stops Copilot as a user stop would. */
  halt(errorText: string): void {
    if (this.isOver) return;
    log.warn(`[Copilot] Stopping the turn: ${errorText}`);
    this.stream.emit({ type: 'error', errorText });
    this.stop();
  }

  // This SDK reports a lost connection to no public hook, so a failed ping is the sign.
  watch(client: CopilotTurnClient): void {
    const timer = setInterval(() => {
      void pingRunning(client).catch(() => this.halt(COPILOT_STOPPED));
      void this.liveGroups();
    }, PING_MS);
    this.over.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  }

  /** Has each command note its process group before it runs, so one that ends at once is known. */
  async noteCommands({ rpc }: CopilotTurnSession): Promise<void> {
    const script = path.join(this.notesFolder, 'note.sh');
    try {
      await mkdir(this.notesFolder, { mode: 0o700 });
      await writeFile(script, 'echo $$ >> "${BASH_SOURCE%/*}/groups"\n');
      const shell = { initScripts: [{ path: script, shell: 'bash' as const }] };
      if (!(await rpc.options.update({ tools: { shell } })).success)
        throw new Error('Script not accepted');
    } catch (error) {
      if (this.isOver) return;
      log.warn("[Copilot] Commands left running won't be ended", error);
      captureMainException(error, { surface: 'copilot-command-notes' });
    }
  }

  /** Ends every noted group that still has a process. */
  async endCommands(): Promise<void> {
    const giveUpAt = Date.now() + STOP_GRACE_MS;
    let groups = await this.liveGroups();
    // Repeated, as a signal can miss a process its group is just starting.
    while (groups.length > 0 && Date.now() < giveUpAt) {
      for (const pid of groups) signalGroup(pid, 'SIGKILL');
      await delay(10);
      groups = await this.liveGroups();
    }
    await rm(this.notesFolder, { recursive: true, force: true });
  }

  /** The noted groups with a process left; checked every tick to drop emptied ones at once. */
  private async liveGroups(): Promise<number[]> {
    const notes = await readFile(path.join(this.notesFolder, 'groups'), 'utf8').catch(() => '');
    const noted = notes.split('\n').map(Number);
    // Never 0 or 1, which would signal Frink's own group or every process.
    const pids = noted.filter((pid) => pid > 1 && !this.endedGroups.has(pid));
    for (const pid of pids) if (!signalGroup(pid, 0)) this.endedGroups.add(pid);
    return pids.filter((pid) => !this.endedGroups.has(pid));
  }

  // The client is then stopped gracefully: a force-stop leaves its background commands running.
  readonly stop = (): void => {
    this.end();
    const stopping = this.session ? this.session.abort() : this.client?.forceStop();
    this.aborting = stopping?.catch((error) => log.warn('[Copilot] Stop failed', error));
  };

  readonly onEvent = (event: SessionEvent): void => {
    // An organisation-required plugin is being installed.
    if (event.type === 'session.managed_plugin_progress') this.halt(MANAGED);
    // Reports while the session opens are checked by the open itself.
    if (!this.session || this.isOver) return;
    if (event.type === 'session.managed_settings_resolved') {
      const problem = managedLayerProblem(event.data);
      if (problem) this.halt(problem === MANAGED ? MANAGED : SETTINGS_LOST);
      return;
    }
    if (event.type === 'tool.execution_start') {
      const { toolCallId, toolName, arguments: args, mcpServerName } = event.data;
      this.gate.noteExecutionStart(toolCallId, toolName, args, mcpServerName);
    }
    mapCopilotEvent(event, this.shown).forEach(this.stream.emit);
    if (
      event.type === 'tool.execution_complete' &&
      this.gate.actedUnasked(event.data.toolCallId, event.data)
    ) {
      this.halt(ACTED_UNASKED_TEXT);
    }
    if (!event.agentId && TURN_ENDS.has(event.type)) this.end();
  };
}

/** Starts Copilot, opens the checked session and sends the prompt; the turn streams through events. */
async function startTurn(turn: CopilotTurn, params: CopilotRunnerParams, deps: CopilotRunnerDeps) {
  const { launch } = params;
  const sdk = await import('@microsoft/copilot-sdk');
  await prepareConfigDirectory(launch.configDirectory);
  params.abortController.signal.throwIfAborted();
  if (turn.isOver) return;
  const createClient = deps.createClient ?? ((options) => new sdk.CopilotClient(options));
  const client = createClient({
    mode: 'coding-agent',
    // Always the user's own Copilot as its own process, never one loaded into Frink.
    runtime: sdk.RuntimeConnection.forSpawnedStdio({
      path: launch.command,
      args: launch.args,
      env: launch.env,
      workingDirectory: params.cwd,
    }),
  });
  turn.client = client;
  liveClients.set(client, turn);
  await client.start().catch((error: Error) => {
    if (!error.message.startsWith(PROTOCOL_MISMATCH)) throw error;
    captureMainException(error, { surface: 'copilot-protocol' });
    throw new Error(NEW_PROTOCOL);
  });
  // Opening a session would start a stopped client again.
  if (turn.isOver) return;
  turn.watch(client);
  // Copilot opens a session on any model name, so the choice is checked against its list instead.
  const offered = await offeredModels(client, deps.listModelsMs ?? LIST_MODELS_MS);
  const choice = chooseModel(offered, params.model);
  if (turn.isOver) return;
  if (choice.refusal) return turn.halt(choice.refusal);
  const options = copilotSessionOptions({
    cwd: params.cwd,
    configDirectory: launch.configDirectory,
    tools: launch.tools,
    gate: turn.gate,
    onEvent: turn.onEvent,
    model: choice.model,
    reasoningEffort: choice.reasoningEffort,
    frinkTools: params.frinkTools,
  });
  const opened = await openCheckedSession(client, {
    options: {
      ...options,
      ...(deps.provider && {
        inference: {
          ...options.inference,
          providers: [deps.provider],
          defaultProvider: deps.provider.name,
        },
        github: { capi: { enabled: false } },
      }),
      hooks: {
        ...options.hooks,
        handlers: {
          onPreToolUse: deps.gateWrapper?.(turn.gate.onPreToolUse) ?? turn.gate.onPreToolUse,
        },
      },
    },
    resumeSessionId: params.resumeSessionId,
    plan: params.mode === 'plan',
    versions: launch.versions,
  });
  if (!opened.ok) return turn.halt(opened.reason);
  if (opened.resumed) {
    // Before the session is set, while its events are still dropped, so no repair arrives unseeded.
    turn.gate.noteInterrupted(await openToolCalls(opened.session, deps.historyMs ?? HISTORY_MS));
  }
  if (turn.isOver) return;
  turn.session = opened.session;
  turn.stream.queue.push({
    type: 'message-metadata',
    messageMetadata: { sessionId: opened.session.sessionId },
  });
  const lostHistory = Boolean(params.resumeSessionId) && !opened.resumed;
  await turn.noteCommands(opened.session);
  if (turn.isOver) return;
  await opened.session.send(messageFor(params, lostHistory));
}

/** Runs one turn of GitHub Copilot through Frink's gate and streams UI chunks. */
export async function* runCopilotAgent(
  params: CopilotRunnerParams,
  deps: CopilotRunnerDeps = {},
): AsyncGenerator<UIMessageChunk, void, undefined> {
  const turn = new CopilotTurn(params);
  yield* frameTurn(
    turn.stream,
    copilotTurnChunks(turn, params, deps),
    () => turn.session?.sessionId,
  );
}

/** One Copilot turn inside the shared framing; its cleanup never yields. */
async function* copilotTurnChunks(
  turn: CopilotTurn,
  params: CopilotRunnerParams,
  deps: CopilotRunnerDeps,
): AsyncGenerator<UIMessageChunk, void, undefined> {
  const { signal } = params.abortController;
  signal.addEventListener('abort', turn.stop, { once: true });
  try {
    // Not awaited, so a stop while Copilot is unresponsive still ends the turn and the client.
    void startTurn(turn, params, deps).catch((error) => {
      if (!signal.aborted) turn.halt(error instanceof Error ? error.message : String(error));
      turn.end();
    });
    yield* turn.stream.queue.drain();
  } finally {
    signal.removeEventListener('abort', turn.stop);
    turn.end();
    // Never yields: a reader that stops listening never resumes this generator.
    if (turn.client) {
      void closeClient(turn.client, turn).catch((error) =>
        log.warn('[Copilot] Did not stop', error),
      );
    }
  }
}
