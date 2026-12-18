/** What every agent, workflow and background command a chat's main agent started is doing, as main
 * folds it from the SDK's frames. Display-only: nothing here ends a wait or a turn. */

export type AgentActivityKind =
  | 'agent'
  | 'workflow'
  | 'workflow-agent'
  | 'command'
  | 'watcher'
  | 'background-task';

/** `ended`: the session went away before an outcome arrived, so none is claimed. */
export type AgentActivityStatus =
  | 'running'
  | 'paused'
  | 'queued'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'ended';

/** One tool call: its name and the few short input fields a readable line is built from. */
export type AgentActivityStep = { name: string; input: Record<string, string> };

export type AgentActivity = {
  /** The SDK task id, which is also the agent id its transcript is named by. */
  id: string;
  /** One run of the task; a resumed task keeps its id and gets a newer run id. */
  runId?: string;
  /** The task that launched this one, or the workflow a workflow agent belongs to. */
  parentId?: string;
  /** 0 for anything the main agent started directly. */
  depth: number;
  kind: AgentActivityKind;
  status: AgentActivityStatus;
  title: string;
  /** The Agent call's `name`, which SendMessage also accepts as an address. */
  name?: string;
  /** The agent type, e.g. `Explore`. */
  role?: string;
  model?: string;
  prompt?: string;
  /** The main agent's tool call that started it, so its card in the chat can be found. */
  toolCallId?: string;
  phase?: { index: number; title: string };
  /** A workflow agent's place in its workflow; the agent that takes over its place keeps it. */
  memberIndex?: number;
  /** The CLI session that owns it; a message or stop must never reach it through another. */
  sessionId?: string;
  startedAt: number;
  endedAt?: number;
  /** Its own last step or change of state; progress summaries and tool heartbeats don't count. */
  lastActivityAt: number;
  /** The model-written one-line status, refreshed about every 30 seconds while it runs. */
  summary?: { text: string; at: number };
  /** The latest tool call in flight, when it started and when the CLI last said it still runs. */
  tool: (AgentActivityStep & { since: number; lastBeatAt?: number }) | null;
  lastStep?: AgentActivityStep;
  steps?: number;
  retry?: { attempt: number; max: number };
  result?: string;
  error?: string;
  /** False while the main agent's call blocks on it. */
  backgrounded?: boolean;
  /** When a SendMessage from the main agent last reached it. */
  lastRelayAt?: number;
  /** A permission card it asked for is open: it can't go on until the user answers. */
  waitingOnYou?: boolean;
  /** Messages the user sent it that it has not read yet: it reads them after its current step. */
  unread?: { id: string; text: string; at: number }[];
};

/** 'socket:agent-activity-changed': a sub-chat's whole list, replacing the last one unless an
 * older `rev` arrives late. */
export type AgentActivityPayload = {
  subChatId: string;
  chatId: string | null;
  rev: number;
  agents: AgentActivity[];
};
