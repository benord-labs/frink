import { type ChildProcess, spawn } from 'node:child_process';
import type {
  GetAuthStatusResponse,
  GetStatusResponse,
  JsonValue,
  ManagedSettingsResolvedData,
  MessageOptions,
  Model,
  PermissionMode,
  SessionEvent,
  SessionHooks,
  SessionMode,
  SessionOptionsBase,
} from '@microsoft/copilot-sdk';
import type { CopilotTurnClient, CopilotTurnSession } from './copilot-runner';
import { FRINK_MCP_KEY } from '../../../../shared/lib/mcp-tool-name';

/** What a session reports when only Frink's own policy applies. */
export const CLIENT_ONLY_POLICY: ManagedSettingsResolvedData = {
  bypassPermissionsDisabled: true,
  clientManaged: true,
  deviceManaged: false,
  failClosed: false,
  managedKeys: ['permissions'],
  policyHelperManaged: false,
  serverManaged: false,
  source: 'client',
};

const EVENT_BASE = {
  id: 'event',
  parentId: null,
  timestamp: new Date(0).toISOString(),
  ephemeral: true,
} satisfies Pick<SessionEvent, 'id' | 'parentId' | 'timestamp'> & { ephemeral: true };

export const managedReport = (data: ManagedSettingsResolvedData): SessionEvent => ({
  ...EVENT_BASE,
  type: 'session.managed_settings_resolved',
  data,
});

/** One piece of the agent's reply text. */
export const says = (deltaContent: string, messageId = 'message-1'): SessionEvent => ({
  ...EVENT_BASE,
  type: 'assistant.message_delta',
  data: { deltaContent, messageId },
});

export const thinks = (deltaContent: string): SessionEvent => ({
  ...EVENT_BASE,
  type: 'assistant.reasoning_delta',
  data: { deltaContent, reasoningId: 'reasoning-1' },
});

export const toolStarts = (
  toolCallId: string,
  toolName: string,
  args: JsonValue,
): SessionEvent => ({
  ...EVENT_BASE,
  type: 'tool.execution_start',
  data: { toolCallId, toolName, arguments: args },
});

export const toolEnds = (toolCallId: string, success: boolean, text = 'done'): SessionEvent => ({
  ...EVENT_BASE,
  type: 'tool.execution_complete',
  data: success
    ? { toolCallId, success, result: { content: text } }
    : { toolCallId, success, error: { message: text } },
});

/** How a resume closes a call an earlier Copilot process never finished. */
export const toolInterrupted = (toolCallId: string): SessionEvent => ({
  ...EVENT_BASE,
  type: 'tool.execution_complete',
  data: { toolCallId, success: false, error: { code: 'interrupted', message: 'interrupted' } },
});

export const IDLE: SessionEvent = { ...EVENT_BASE, type: 'session.idle', data: {} };

/** Copilot CLI 1.0.97 calling Frink's own searchProjects, recorded offline against Frink's real
 * server on 2026-11-20; ids, timings and telemetry are left out. */
export const RECORDED_COPILOT_FRINK_TOOL: SessionEvent[] = [
  {
    ...EVENT_BASE,
    type: 'tool.execution_start',
    data: {
      toolCallId: 'call_frink-tool_0',
      toolName: `${FRINK_MCP_KEY}-searchProjects`,
      arguments: { query: '' },
      toolTitle: 'searchProjects',
      mcpServerName: FRINK_MCP_KEY,
      mcpConfigServerName: FRINK_MCP_KEY,
      mcpTransport: 'http',
      mcpConfigSource: 'user',
      mcpToolName: 'searchProjects',
    },
  },
  {
    ...EVENT_BASE,
    type: 'tool.execution_complete',
    data: {
      toolCallId: 'call_frink-tool_0',
      success: true,
      result: {
        content: '{"projects":[]}',
        detailedContent: '{"projects":[]}',
        contents: [{ type: 'text', text: '{\n  "projects": []\n}' }],
      },
    },
  },
];
/** The main agent is done while a command it started still runs. */
export const AGENT_IDLE: SessionEvent = { ...EVENT_BASE, type: 'assistant.idle', data: {} };

type HookAnswer = Awaited<ReturnType<NonNullable<SessionHooks['onPreToolUse']>>>;

/** One turn as the fake plays it: the prompt it got, and the events and hook calls it sends. */
type FakeTurn = {
  message: MessageOptions;
  emit(event: SessionEvent): void;
  preToolUse(toolName: string, toolArgs: JsonValue): Promise<HookAnswer>;
  /** Starts a shell command as Copilot does: in its own process group, after the init scripts. */
  shell(command: string): ChildProcess;
  /** The CLI process dies: its connection stops answering. */
  crash(): void;
};

type FakeCopilotSetup = {
  status?: GetStatusResponse;
  auth?: GetAuthStatusResponse;
  /** The managed-settings report sent while the session opens; null sends none. */
  managed?: ManagedSettingsResolvedData | null;
  /** A report sent while Frink checks the permission mode. */
  managedLater?: ManagedSettingsResolvedData;
  permissionMode?: PermissionMode;
  /** The mode a session opens in; Copilot keeps a resumed session's mode. */
  mode?: SessionMode;
  /** The resume reports Frink's policy, then fails. */
  resumeFails?: boolean;
  planFails?: boolean;
  /** Plays the turn after the prompt; by default the session goes idle at once. */
  turn?: (play: FakeTurn) => void | Promise<void>;
  /** The prompt is taken but Copilot never answers. */
  sendHangs?: boolean;
  /** Copilot finishes starting once this settles. */
  started?: Promise<void>;
  /** Copilot does not take the scripts Frink asks each command to start with. */
  scriptsRefused?: boolean;
  /** The client's graceful stop never finishes. */
  stopHangs?: boolean;
  models?: Model[];
  /** The session's history when asked; it may emit events, throw or never answer. */
  history?: (play: Omit<FakeTurn, 'message'>) => Promise<SessionEvent[]>;
};

type OpenedSession = { how: 'create' | 'resume'; sessionId?: string; config: SessionOptionsBase };

/** A Copilot client double that records how each session was opened and how it was stopped. */
export function fakeCopilotClient(setup: FakeCopilotSetup = {}) {
  const opened: OpenedSession[] = [];
  let disconnects = 0;
  const sent: MessageOptions[] = [];
  const calls: string[] = [];
  let mode: SessionMode = setup.mode ?? 'interactive';
  let crashed = false;
  let initScripts: string[] = [];
  let lastConfig: SessionOptionsBase | undefined;
  const report = (config: SessionOptionsBase | undefined, data: ManagedSettingsResolvedData) =>
    config?.events?.onEvent?.(managedReport(data));
  const play: Omit<FakeTurn, 'message'> = {
    emit: (event) => lastConfig?.events?.onEvent?.(event),
    preToolUse: async (toolName, toolArgs) =>
      lastConfig?.hooks?.handlers?.onPreToolUse?.(
        {
          sessionId: session.sessionId,
          timestamp: new Date(0),
          workingDirectory: '',
          toolName,
          toolArgs,
        },
        { sessionId: session.sessionId },
      ),
    shell: (command) =>
      spawn(
        '/bin/bash',
        ['-c', [...initScripts.map((file) => `. '${file}'`), command].join('\n')],
        {
          detached: true,
        },
      ),
    crash: () => {
      crashed = true;
    },
  };
  const session: CopilotTurnSession = {
    sessionId: 'copilot-session',
    rpc: {
      permissions: {
        getMode: async () => {
          if (setup.managedLater) report(lastConfig, setup.managedLater);
          return { mode: setup.permissionMode ?? 'manual' };
        },
      },
      mode: {
        get: async () => mode,
        set: async (params) => {
          if (setup.planFails) throw new Error('mode change failed');
          mode = params.mode;
          return { status: 'applied', modelChanged: false };
        },
      },
      options: {
        update: async ({ tools }) => {
          initScripts = (tools?.shell?.initScripts ?? []).map((script) => script.path);
          return { success: !setup.scriptsRefused };
        },
      },
    },
    disconnect: async () => {
      disconnects += 1;
    },
    send: async (message) => {
      sent.push(message);
      if (setup.sendHangs) return new Promise<string>(() => {});
      const turn = setup.turn ?? (({ emit }) => emit(IDLE));
      void Promise.resolve().then(() => turn({ ...play, message }));
      return 'sent-message';
    },
    abort: async () => {
      calls.push('abort');
    },
    getEvents: async () => {
      calls.push('getEvents');
      return setup.history?.(play) ?? [];
    },
  };
  const open = (config: SessionOptionsBase, sessionId: string) => {
    lastConfig = config;
    session.sessionId = sessionId;
    const data = setup.managed === undefined ? CLIENT_ONLY_POLICY : setup.managed;
    if (data) report(config, data);
    return session;
  };
  const client: CopilotTurnClient = {
    start: async () => {
      calls.push('start');
      await setup.started;
    },
    stop: async () => {
      calls.push('stop');
      if (setup.stopHangs) await new Promise(() => {});
      return [];
    },
    forceStop: async () => {
      calls.push('forceStop');
    },
    // As in the SDK: reading `rpc` throws once the client is stopped.
    get rpc() {
      if (calls.includes('stop') || calls.includes('forceStop')) {
        throw new Error('Client is not connected. Call start() first.');
      }
      return {
        ping: async () => {
          if (crashed) throw new Error('Connection is closed.');
          return { message: 'pong', timestamp: new Date(0).toISOString(), protocolVersion: 4 };
        },
      };
    },
    listModels: async () => setup.models ?? [],
    getStatus: async () => setup.status ?? { version: '1.0.129', protocolVersion: 4 },
    getAuthStatus: async () =>
      setup.auth ?? { isAuthenticated: true, authType: 'user', host: 'https://github.com' },
    createSession: async (config) => {
      opened.push({ how: 'create', config });
      return open(config, 'copilot-session');
    },
    resumeSession: async (sessionId, config) => {
      opened.push({ how: 'resume', sessionId, config });
      if (setup.resumeFails) {
        report(config, CLIENT_ONLY_POLICY);
        throw new Error('Session not found');
      }
      return open(config, sessionId);
    },
  };
  return { client, session, opened, sent, calls, play, disconnects: () => disconnects };
}
