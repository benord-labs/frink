/* eslint-disable max-lines, max-lines-per-function */
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { exposeElectronTRPC } from 'trpc-electron/main';
import type { ShellOpenExternalResult } from '../shared/shell-external-url';
import type { TranscriptTerminalDurability } from '../shared/types/assistant-message';
import type { ChatMode } from '../shared/types/chat-mode';
import type { DesktopBroadcastChannel } from '../shared/types/desktop-channel';
import type { FlowConsentPromptData } from '../shared/types/flows/flow-consent';
import { NOTICE_MESSAGE, type NoticeMessage } from '../shared/types/notice';
import type {
  PendingMoveChatProjection,
  PromptData,
  SocketPermissionProjection,
} from '../shared/types/permissions';
import type { TaskChatReadyData } from '../shared/types/task-chat-ready';
import type { TrayTarget } from '../shared/types/tray';
import { type ArtifactPreviewApi, artifactPreviewApi } from './artifact-preview';
import { type BriefApi, type BriefChannel, createBriefApi } from './brief';
import { browserBridge } from './browser';
import { type LeaveGuardApi, leaveGuardApi } from './leave-guard';
import { createListeners } from './listen';
import { createListeningApi, type ListeningApi } from './listening';
import { initPreloadSentry } from './sentry';
import type { UpdateInfo, UpdateProgress } from './update-types';

void initPreloadSentry();

// Isolated QA boots wipe the profile; pre-seeding the welcome flag lands the driver on
// the feature shell. The literal must match STORAGE_KEY in renderer WelcomeSplash (no cross-process import).
if (process.env.FRINK_QA_SKIP_WELCOME) {
  window.localStorage.setItem('frink:has-seen-welcome', 'true');
}
if (process.env.FRINK_CDP_PORT) contextBridge.exposeInMainWorld('__FRINK_QA__', true);

type MoveChatRequest = Omit<PendingMoveChatProjection, 'operation'>;

exposeElectronTRPC();

// Expose Electron webUtils for drag-and-drop file path resolution (used by file tree and terminal)
contextBridge.exposeInMainWorld('webUtils', {
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
});

/** execute-complete payload: `finalParts` is authoritative for the main-minted stream epoch. */
type SocketExecuteCompleteData = {
  chatId: string;
  subChatId: string;
  assistantMessageId: string;
  sessionId?: string;
  metadata?: unknown;
  finalParts?: unknown[];
  /** Set only for a between-turn wake burst — the observer lane's ownership signal. */
  wakeBurst?: boolean;
  continuesWakeHold?: boolean;
  streamEpoch?: string;
  observerOwned?: boolean;
};

const { on, listen } = createListeners(ipcRenderer);

contextBridge.exposeInMainWorld('desktopApi', {
  // Platform info
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('app:version'),
  isPackaged: () => ipcRenderer.invoke('app:isPackaged'),

  // Auto-update methods
  checkForUpdates: (force?: boolean) => ipcRenderer.invoke('update:check', force),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),

  // Auto-update event listeners
  onUpdateChecking: listen('update:checking'),
  onUpdateAvailable: listen('update:available'),
  onUpdateNotAvailable: listen('update:not-available'),
  onProviderUnbridged: listen('provider:unbridged'),
  onUpdateProgress: listen('update:progress'),
  onUpdateDownloaded: listen('update:downloaded'),
  onUpdateError: listen('update:error'),
  onUpdateManualCheck: listen('update:manual-check'),

  // File operation progress (cross-project copy/move)
  onFileOperationProgress: listen('files:operation-progress'),

  // Window controls
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximize: () => ipcRenderer.invoke('window:maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  windowIsFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  artifactPreview: artifactPreviewApi,
  brief: createBriefApi(ipcRenderer),
  notice: (message: NoticeMessage) => ipcRenderer.send(NOTICE_MESSAGE, message),
  listening: createListeningApi(ipcRenderer),
  browser: browserBridge,
  getWindowFrameState: () => ipcRenderer.invoke('window:get-frame-state'),

  // Window events
  onFullscreenChange: listen('window:fullscreen-change'),
  onFocusChange: listen('window:focus-change'),

  ...leaveGuardApi,

  // Zoom controls
  zoomIn: () => ipcRenderer.invoke('window:zoom-in'),
  zoomOut: () => ipcRenderer.invoke('window:zoom-out'),

  // DevTools
  toggleDevTools: () => ipcRenderer.invoke('window:toggle-devtools'),
  unlockDevTools: () => ipcRenderer.invoke('window:unlock-devtools'),

  // Analytics
  setAnalyticsOptOut: (optedOut: boolean) => ipcRenderer.invoke('analytics:set-opt-out', optedOut),

  // Native features
  showNotification: (options: { title: string; body: string }) =>
    ipcRenderer.invoke('app:show-notification', options),
  openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),

  // MCP auto-import completion event (boot-time + post-auth)
  onMcpImported: listen('mcp:imported'),

  // MCP OAuth completion event (from main process after authorization code exchange)
  onMcpAuthCompleted: listen('mcp-auth-completed'),

  // Shortcut events (from main process menu accelerators)
  onShortcutNewAgent: listen('shortcut:new-agent'),
  onTrayOpen: listen('tray:open'),

  // File change events (from Claude Write/Edit tools)
  onFileChanged: listen('file-changed'),

  // Git status change events (from file watcher)
  onGitStatusChanged: listen('git:status-changed'),

  // IDE config change detection (agents, skills, hooks, etc.)
  onIdeConfigChanged: listen('ide-config:changed'),

  // Subscribe to git watcher for a worktree (from renderer)
  subscribeToGitWatcher: (worktreePath: string) =>
    ipcRenderer.invoke('git:subscribe-watcher', worktreePath),
  unsubscribeFromGitWatcher: (worktreePath: string) =>
    ipcRenderer.invoke('git:unsubscribe-watcher', worktreePath),

  // Task execution events (from work queue)
  onTaskChatReady: listen('task:chat-ready'),

  onAgentRequestMoveChat: listen('agent:request-move-chat'),
  sendAgentMoveChatResponse: (requestId: string, approved: boolean) =>
    ipcRenderer.send('agent:move-chat-response', { requestId, approved }),

  onAgentMoveChatApproved: listen('agent:move-chat-approved'),

  // Permission prompt events (from main process) - LOCAL IPC
  onPermissionRequest: listen('permission:request'),
  sendPermissionResponse: (response) => ipcRenderer.send('permission:response', response),

  onPermissionDismiss: listen('permission:dismiss'),

  // Socket-based permission events
  onSocketPermissionRequest: listen('socket:permission-request'),
  sendSocketPermissionResponse: (response) =>
    ipcRenderer.send('socket:permission-response', response),

  onSocketPermissionDismiss: listen('socket:permission-dismiss'),

  // Socket events
  onSocketError: listen('socket:error'),
  onSocketStreamChunk: listen('socket:stream-chunk'),
  onSocketExecuteStart: listen('socket:execute-start'),
  onSocketExecuteComplete: listen('socket:execute-complete'),
  onSocketTaskSignalPersisted: listen('socket:task-signal-persisted'),
  onSocketMessageSaved: listen('socket:message-saved'),

  onSocketFlowExecutionEvent: listen('socket:flow-execution-event'),
  onSocketFlowChatReply: listen('socket:flow-chat-reply'),
  onSubChatModeChanged: listen('socket:sub-chat-mode-changed'),

  // Socket connection status events
  on,
} satisfies DesktopApi);

// Type definitions
export type DesktopApi = LeaveGuardApi & {
  platform: NodeJS.Platform;
  getVersion: () => Promise<string>;
  isPackaged: () => Promise<boolean>;
  // Auto-update
  checkForUpdates: () => Promise<UpdateInfo | null>;
  downloadUpdate: () => Promise<boolean>;
  installUpdate: () => void;
  onUpdateChecking: (callback: () => void) => () => void;
  onUpdateAvailable: (callback: (info: UpdateInfo) => void) => () => void;
  onUpdateNotAvailable: (callback: () => void) => () => void;
  /** Spawn-time signal: this project has skills the spawning tool can't read (offer to copy across). */
  onProviderUnbridged: (
    callback: (data: {
      projectId: string;
      providerKind: 'claude-code' | 'cursor';
      skills: { name: string; sourcePath: string }[];
    }) => void,
  ) => () => void;
  onUpdateProgress: (callback: (progress: UpdateProgress) => void) => () => void;
  onUpdateDownloaded: (callback: (info: UpdateInfo) => void) => () => void;
  onUpdateError: (callback: (error: string) => void) => () => void;
  onUpdateManualCheck: (callback: () => void) => () => void;
  onFileOperationProgress: (
    callback: (progress: {
      operationId: string;
      current: number;
      total: number;
      currentFile: string;
      done: boolean;
    }) => void,
  ) => () => void;
  // Window controls
  windowMinimize: () => Promise<void>;
  windowMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;
  windowIsMaximized: () => Promise<boolean>;
  windowIsFullscreen: () => Promise<boolean>;
  artifactPreview: ArtifactPreviewApi;
  brief: BriefApi;
  /** What the page with Frink's own notification cards tells main. */
  notice: (message: NoticeMessage) => void;
  listening: ListeningApi;
  browser: typeof browserBridge;
  getWindowFrameState: () => Promise<boolean>;
  onFullscreenChange: (callback: (isFullscreen: boolean) => void) => () => void;
  onFocusChange: (callback: (isFocused: boolean) => void) => () => void;
  zoomIn: () => Promise<void>;
  zoomOut: () => Promise<void>;
  toggleDevTools: () => Promise<void>;
  unlockDevTools: () => Promise<void>;
  setAnalyticsOptOut: (optedOut: boolean) => Promise<void>;
  showNotification: (options: { title: string; body: string }) => Promise<void>;
  openExternal: (url: string) => Promise<ShellOpenExternalResult>;
  // MCP auto-import
  onMcpImported: (
    callback: (result: { imported: number; conflicts: number }) => void,
  ) => () => void;
  // MCP OAuth
  onMcpAuthCompleted: (
    callback: (data: {
      serverName: string;
      projectPath?: string;
      success: boolean;
      error?: string;
    }) => void,
  ) => () => void;
  // Shortcuts
  onShortcutNewAgent: (callback: () => void) => () => void;
  onTrayOpen: (callback: (target: TrayTarget) => void) => () => void;
  // Socket connection status events
  on: (
    channel: DesktopBroadcastChannel | BriefChannel,
    callback: (data?: unknown) => void,
  ) => () => void;
  // File changes
  onFileChanged: (
    callback: (data: { filePath: string; type: string; subChatId: string }) => void,
  ) => () => void;
  // Git status changes (from file watcher)
  onGitStatusChanged: (
    callback: (data: {
      worktreePath: string;
      changes: Array<{ path: string; type: 'add' | 'change' | 'unlink' }>;
    }) => void,
  ) => () => void;
  // IDE config change detection (agents, skills, hooks, etc.)
  onIdeConfigChanged?: (
    callback: (data: {
      worktreePath: string;
      changes: Array<{ resourceType: string; origin: string; type?: string }>;
    }) => void,
  ) => () => void;
  subscribeToGitWatcher: (worktreePath: string) => Promise<void>;
  unsubscribeFromGitWatcher: (worktreePath: string) => Promise<void>;
  // Task execution events
  onTaskChatReady: (callback: (data: TaskChatReadyData) => void) => () => void;
  // Dynamic chat: agent requested to move current chat to another project (blocking until user approves/denies)
  onAgentRequestMoveChat: (callback: (data: MoveChatRequest) => void) => () => void;
  sendAgentMoveChatResponse: (requestId: string, approved: boolean) => void;
  // Fired by main after user approves move-chat; renderer switches to moved chat (same chat, new project)
  onAgentMoveChatApproved: (
    callback: (data: {
      chatId: string;
      subChatId: string;
      projectId: string;
      projectName: string;
      projectPath: string;
      requestedWorktreePath: string | null;
      navigationSessionId: string;
    }) => void,
  ) => () => void;
  // Permission prompt events
  /** TODO: for local execution mode (proxy.ts). Not used yet: every run asks through
   * onSocketPermissionRequest below. */
  onPermissionRequest: (
    callback: (data: {
      requestId: string;
      scope:
        | { type: 'git_remote'; gitRemote: string }
        | { type: 'folder'; folderId: string }
        | { type: 'bash' };
      path: string;
      operation: 'read' | 'write' | 'delete' | 'bash';
      reason?: string;
      taskId?: string;
      projectPath?: string;
      /** v2 dispatcher prompt context. */
      prompt?: PromptData;
      /** Set for type 'flow_consent' — the per-flow agent-run card. */
      flowConsent?: FlowConsentPromptData;
    }) => void,
  ) => () => void;
  sendPermissionResponse: (response: {
    requestId: string;
    approved: boolean;
    scope?: 'project' | 'user';
    ruleString?: string;
    ruleType?: 'allow' | 'deny' | 'ask';
  }) => void;
  // Pop a timed-out LOCAL-IPC prompt from the renderer queue (proxy.ts, dynamic-chat-server.ts).
  onPermissionDismiss: (callback: (data: { requestId: string }) => void) => () => void;
  // Socket-based permission events
  onSocketPermissionRequest: (callback: (data: SocketPermissionProjection) => void) => () => void;
  sendSocketPermissionResponse: (response: {
    chatId: string;
    subChatId: string;
    requestId: string;
    approved: boolean;
    /** Set when the response is a system-driven cancellation (pane close, timeout) — persistence paths must skip. */
    timedOut?: boolean;
    scope?: 'project' | 'user';
    ruleString?: string;
    ruleType?: 'allow' | 'deny' | 'ask';
    /** "Always allow this flow" — writes flows.agent_invocable, not a rule. */
    flowGrant?: boolean;
  }) => void;
  // Pop a timed-out SOCKET prompt from the renderer queue (executor.ts).
  onSocketPermissionDismiss: (callback: (data: { requestId: string }) => void) => () => void;
  // Socket events
  onSocketError: (
    callback: (data: {
      chatId: string;
      subChatId: string;
      error: string;
      assistantMessageId?: string;
      /** UUID we attempted to resume; present when the failure was a stale Claude session. */
      failedSessionId?: string;
      /** Error classification (e.g. 'RATE_LIMIT_SDK') — drives renderer toast + failure handling. */
      category?: string;
      streamEpoch?: string;
      terminalDurability?: TranscriptTerminalDurability;
    }) => void,
  ) => () => void;
  onSocketStreamChunk: (
    callback: (data: {
      chatId: string;
      subChatId: string;
      assistantMessageId: string;
      chunk: unknown;
      parts?: unknown[];
      messageIndex: number;
      streamEpoch?: string;
    }) => void,
  ) => () => void;
  onSocketExecuteStart: (
    callback: (data: { chatId: string; subChatId: string; assistantMessageId: string }) => void,
  ) => () => void;
  onSocketExecuteComplete: (callback: (data: SocketExecuteCompleteData) => void) => () => void;
  onSocketTaskSignalPersisted: (
    callback: (data: { taskId: string; status: string; isFlowLinked: boolean }) => void,
  ) => () => void;
  onSocketMessageSaved: (
    callback: (data: {
      chatId: string;
      subChatId: string;
      message: { id: string; role: string; parts: unknown[] };
    }) => void,
  ) => () => void;
  onSocketFlowExecutionEvent: (
    callback: (data: import('../shared/types/flow').FlowExecutionEvent) => void,
  ) => () => void;
  onSocketFlowChatReply: (
    callback: (data: {
      chatId: string;
      subChatId: string;
      message: string;
      flowRunId: string;
      nodeRunId: string;
    }) => void,
  ) => () => void;
  onSubChatModeChanged: (
    callback: (data: { chatId: string; subChatId: string; mode: ChatMode }) => void,
  ) => () => void;
};
