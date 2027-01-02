import { z } from 'zod';
import { CODEX_SPEEDS, type CodexSpeed } from '../execution';
import { type RecoveryKind, recoveryKindSchema } from '../flow-run/resume';
import type { BotProfile } from '../bot';
import type { AgentUserQuestion } from '../task-signal';
import type { MobileAnswered, MobileAttachmentPart, MobileToolPart } from './mobile-agent';
import type { MobileApp } from './mobile-app';
import { type MobileBot, mobileBotRequests, type MobileBotResponses } from './mobile-bot';
import { mobilePeekRequests, type MobilePeekResponses } from './mobile-peeks';
import type { MobilePickerModel } from './mobile-picker';

const id = z.string().min(1).max(200);
/** @public Per message, matching the desktop composer's image cap plus room for files. */
export const MOBILE_MAX_ATTACHMENTS = 10;
const chatIdentity = { chatId: id, subChatId: id };
/** Lists are a growing window: the phone re-polls the first `limit` rows and raises it to see more. */
const listLimit = z.number().int().min(1).max(200);
const MOBILE_CHAT_MODES = ['agent', 'plan', 'debug'] as const;
export const mobileRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('overview'),
    limits: z
      .object({
        attention: listLimit.optional(),
        running: listLimit.optional(),
        // Phones built while the Queue had an Inbox still send this; nothing is listed for it.
        inbox: listLimit.optional(),
      })
      .strict()
      .optional(),
    // The phone confirms a Retry that may repeat a step's side effects; older phones omit it.
    confirmsSideEffects: z.literal(true).optional(),
  }),
  z.object({ type: z.literal('flows') }),
  z.object({ type: z.literal('flow'), id, runLimit: z.number().int().min(1).max(100).optional() }),
  z.object({ type: z.literal('run'), id }),
  z.object({ type: z.literal('startFlow'), id, requestId: z.uuid() }),
  z.object({ type: z.literal('setFlowEnabled'), id, enabled: z.boolean() }),
  z.object({ type: z.literal('cancelRun'), id }),
  // A Queue task's row actions, gated on the computer by the desktop Work Queue's own rules.
  z.object({ type: z.literal('completeTask'), id }),
  // Continue or Retry, as the row's recoveryKind labels it. Older phones omit it: carry on.
  // `recoveryNodeRunId` pins the Flow step the user saw (and confirmed), as the row listed it.
  z.object({
    type: z.literal('continueTask'),
    id,
    kind: recoveryKindSchema.optional(),
    recoveryNodeRunId: id.optional(),
  }),
  z.object({
    type: z.literal('resumeNode'),
    runId: id,
    nodeRunId: id,
    actionToken: z.string().regex(/^[a-f0-9]{64}$/),
    action: z.enum(['approve', 'skip']),
  }),
  z.object({
    type: z.literal('chats'),
    limit: listLimit.optional(),
    // Matched on the computer against chat and project names, so search covers every chat.
    query: z.string().trim().max(100).optional(),
  }),
  z.object({ type: z.literal('projects') }),
  z.object({
    type: z.literal('chat'),
    id,
    subChatId: id.optional(),
    beforeMessageId: id.optional(),
  }),
  // One picture of a conversation, by the `picture` its attachment part carries.
  z.object({ type: z.literal('chatPicture'), ...chatIdentity, picture: z.string().max(400) }),
  z.object({
    type: z.literal('createChat'),
    projectId: id,
    // Omitted when the phone starts a chat from its first message; the computer names it from that.
    name: z.string().trim().min(1).max(100).optional(),
    // False works in the project folder itself, like desktop's Local mode. Older phones omit it.
    useWorktree: z.boolean().optional(),
    mode: z.enum(MOBILE_CHAT_MODES).optional(),
  }),
  z.object({
    type: z.literal('sendMessage'),
    ...chatIdentity,
    requestId: z.uuid(),
    // May be empty when the message is only attachments; the bridge requires one or the other.
    text: z.string().trim().max(32000),
    attachments: z.array(id).max(MOBILE_MAX_ATTACHMENTS).optional(),
  }),
  // Joins the running turn at its next step (desktop's Steer); never starts a turn.
  z.object({
    type: z.literal('steerMessage'),
    ...chatIdentity,
    requestId: z.uuid(),
    text: z.string().trim().min(1).max(32000),
  }),
  z.object({ type: z.literal('composer'), ...chatIdentity }),
  z.object({
    type: z.literal('updateComposer'),
    ...chatIdentity,
    patch: z
      .object({
        modelId: id.optional(),
        autoMode: z.boolean().optional(),
        codexSpeed: z.enum(CODEX_SPEEDS).optional(),
        thinkingEnabled: z.boolean().optional(),
      })
      .strict(),
  }),
  z.object({
    type: z.literal('setMode'),
    ...chatIdentity,
    mode: z.enum(MOBILE_CHAT_MODES),
  }),
  z.object({ type: z.literal('setAccount'), ...chatIdentity, accountId: id.nullable() }),
  z.object({ type: z.literal('stopChat'), ...chatIdentity }),
  z.object({ type: z.literal('deleteChat'), chatId: id }),
  z.object({
    type: z.literal('answerQuestion'),
    ...chatIdentity,
    id,
    source: z.enum(['live', 'parked']),
    requestId: z.uuid(),
    answers: z.record(z.string().max(4000), z.string().trim().min(1).max(8000)),
  }),
  z.object({
    type: z.literal('respondPermission'),
    ...chatIdentity,
    requestId: id,
    approved: z.boolean(),
  }),
  // Desktop's Approve: starts building from the plan awaiting review, which must still be `planId`.
  z.object({ type: z.literal('approvePlan'), ...chatIdentity, planId: id, requestId: z.uuid() }),
  // Live updates for one conversation, pushed as `evt` frames on the channel that asked.
  z.object({ type: z.literal('watchChat'), chatId: id, subChatId: id.optional() }),
  z.object({ type: z.literal('unwatchChat'), sub: z.uuid() }),
  // The chat worktree's uncommitted changes; `summaryOnly` answers the totals with no files.
  z.object({ type: z.literal('chatChanges'), chatId: id, summaryOnly: z.boolean().optional() }),
  // The icon of one app the overview lists. It changes rarely and can be big, so it is asked for once.
  z.object({ type: z.literal('appIcon'), id }),
  // The phone could not serve an app to its own web view, and has no error reports of its own.
  z.object({ type: z.literal('appUnopened') }),
  ...mobileBotRequests,
  ...mobilePeekRequests,
]);

export type MobileRequest = z.infer<typeof mobileRequestSchema>;
export type MobileQuestion = {
  id: string;
  source: 'live' | 'parked';
  chatId: string;
  subChatId: string;
  title: string;
  questions: AgentUserQuestion[];
};
export type MobilePermission = {
  requestId: string;
  chatId: string;
  subChatId: string;
  title: string;
  description: string;
  supported: boolean;
  /** The title of the sub-agent that asks, when one does. */
  subAgentTitle?: string;
  /** A message of the bot's that waits to be sent, asked about in its own words. */
  isSend?: boolean;
};
export type MobileQueueItem = {
  id: string;
  title: string;
  summary: string;
  status: string;
  section: MobileQueueSection;
  chatId: string | null;
  subChatId: string | null;
  flowRunId: string | null;
  projectName: string | null;
  /** Latest of completion, start or creation: when this item last changed state. */
  activityAt: string;
  /** The row actions the phone may send; a Flow item starts through its run. */
  actions: MobileTaskAction[];
  /** What `continueTask` does: resume the session or run again. Older computers omit it. */
  recoveryKind?: RecoveryKind;
  /** Its Retry re-runs a started non-agent step that may repeat what it did, so it confirms. */
  confirmSideEffects?: boolean;
  /** The Flow step `continueTask` recovers through; the request pins it. */
  recoveryNodeRunId?: string;
};
export type MobileTaskAction = 'continueTask' | 'completeTask';
/** @public Read by the mobile app. */
export type MobileQueueSection = 'attention' | 'running';
/** Chats counted once each: needing the user wins over running. */
export type MobileAgentCounts = { running: number; needsYou: number };
export type MobileOverview = {
  machineName: string;
  executionReady: boolean;
  appVersion: string;
  /** Charge left while it runs on battery. Absent on the charger, or when it cannot say. */
  batteryPercent?: number;
  queue: MobileQueueItem[];
  /** Exact totals per section, independent of how many rows were sent. */
  counts: Record<MobileQueueSection, number>;
  more: Record<MobileQueueSection, boolean>;
  questions: MobileQuestion[];
  permissions: MobilePermission[];
  agents: MobileAgentCounts;
  /** Frink's bot. Older computers omit it, and there its chat is one like any other. */
  bot?: MobileBot;
  /** The owner's apps. Older computers omit it, and can't open one for the phone. */
  apps?: MobileApp[];
};
export type MobileFlow = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger: string;
  latestRunId: string | null;
  /** Status of the live run, if one is running or paused. */
  status: string | null;
  /** The most recent run of any status. */
  lastRun: { id: string; status: string; at: string } | null;
};
/** The current saved definition, independent of any historical run's graph. */
export type MobileFlowDefinition = {
  versionNumber: number;
  nodes: Array<{
    id: string;
    label: string;
    blockType: string;
    parentId: string | null;
    instructions: string | null;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    label: string | null;
    sourceHandle: string | null;
  }>;
};
type MobileRunSummary = {
  id: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
};
export type MobileRunNode = {
  id: string;
  label: string;
  status: string;
  detail: string;
  chatId: string | null;
  subChatId: string | null;
  actions: Array<'approve' | 'skip'>;
  actionToken: string;
  startedAt: string | null;
  completedAt: string | null;
};
export type MobileRun = MobileRunSummary & {
  flowId: string;
  flowName: string;
  nodes: MobileRunNode[];
};
type MobileChat = { id: string; name: string; projectId: string | null };
/** `background` is a turn parked on background work (a Monitor or Command): desktop's static
 *  "Background" state, which does not count as running. */
export type MobileActivity = 'running' | 'background' | 'idle';
/** A chat list row; `activity` is the busiest of its conversations. */
export type MobileChatSummary = MobileChat & {
  activity: MobileActivity;
  /** `flow` when the chat is a Flow run's step; manual tasks and ordinary chats are `chat`. */
  kind: 'chat' | 'flow';
  /** Last activity (messages, mode or session changes) in any of its conversations. */
  lastActiveAt: string;
  projectName: string | null;
  /** A plan in it waits for the user's Approve. Older computers omit it. */
  planOpen?: boolean;
  /** What it asks or said last, in one line. Older computers omit it, as do chats with no reply since. */
  says?: string;
  /** What it waits on the person for, when it does. Older computers omit it. */
  waits?: string;
};
export type MobileProject = { id: string; name: string; lastActiveAt: string | null };
export type MobilePage<T> = { items: T[]; hasMore: boolean };
/** A stretch of the user's words; `mention` marks a name the desktop draws as a badge. A part's runs
 * join to its `text`, which a phone without badges shows as it is. */
export type MobileTextRun = {
  text: string;
  mention?: 'file' | 'folder' | 'skill' | 'agent' | 'tool' | 'chat';
};
export type MobileMessagePart =
  | { type: 'text'; text: string; runs?: MobileTextRun[] }
  | MobileToolPart
  | MobileAttachmentPart
  /** A message the user steered into the running turn. */
  | { type: 'steer'; text: string; runs?: MobileTextRun[] }
  /** A plan Frink wrote for review, as markdown. */
  | { type: 'plan'; id: string; text: string };
export type MobileMessage = {
  id: string;
  role: string;
  text: string;
  /** Epoch ms when a reply began, once it is over. */
  at?: number;
  /** How long a reply took in ms, once it is over. */
  durationMs?: number;
  /** Set when the user's words answer questions the agent asked; `text` still says them in full. */
  answered?: MobileAnswered;
  parts?: MobileMessagePart[];
};
export type MobileChatMode = (typeof MOBILE_CHAT_MODES)[number];
type MobileAccount = {
  id: string;
  label: string;
  type: string;
  isDefault: boolean;
  isAuthenticated: boolean;
};
/** Everything the phone composer shows: the chat's settings (owned by the computer) + choices. */
export type MobileComposer = {
  mode: MobileChatMode;
  /** Debug needs a project, as on desktop. */
  debugAvailable: boolean;
  provider: 'claude' | 'codex';
  account: {
    id: string | null;
    label: string;
    type: string;
    isAuthenticated: boolean;
    isProjectOverride: boolean;
  } | null;
  /** The chat's project, or null for a chat without one. */
  projectId: string | null;
  accounts: MobileAccount[];
  /** The provider's picker rows, filtered to what the desktop picker shows. */
  models: MobilePickerModel[];
  settings: {
    modelId: string;
    autoMode: boolean;
    codexSpeed: CodexSpeed;
    thinkingEnabled: boolean;
  };
  /** Empty when Auto can be used with this account and model. */
  autoUnavailableReason: string;
  /** Credit multiplier of each paid Codex speed on the selected model; null = not offered. */
  codexSpeedCredits: Record<Exclude<CodexSpeed, 'standard'>, number | null>;
  /** The bundled Claude CLI accepts the Extra High effort. */
  xhighSupported: boolean;
  /** The bundled Claude CLI runs Ultra at any effort. */
  ultraSupported: boolean;
};
export type MobileAttachment = { id: string; kind: 'image' | 'file'; name: string; size: number };
export type MobileChatDetail = {
  chat: MobileChat;
  subChatId: string;
  subChats: Array<{ id: string; name: string; activity: MobileActivity }>;
  messages: MobileMessage[];
  hasMore: boolean;
  /** The selected conversation's activity. */
  activity: MobileActivity;
  /** `flow` when the conversation is a Flow run's step; stopping it ends the whole run. */
  kind: 'chat' | 'flow';
  error: string | null;
  questions: MobileQuestion[];
  permissions: MobilePermission[];
  /** The plan waiting for Approve or Send back; null once decided, or when a Flow run owns it. */
  pendingPlanId: string | null;
  /** How Frink's bot looks, when this is its chat. */
  bot?: BotProfile;
};
/** Everything in a chat's detail except its transcript and the conversation it is for. */
export type MobileChatState = Omit<MobileChatDetail, 'messages' | 'subChatId'>;
/** One change to a watched conversation, applied as `applyChatOps` in shared/lib/mobile-chat-ops
 * does. After `append` or `parts`, `text` is the message's text parts joined by newlines. */
export type MobileChatOp =
  /** Replaces the message with this id in place, or adds it after the last one. */
  | { op: 'upsert'; message: MobileMessage }
  /** Adds `text` to the end of the text part at `partIndex`, which has no badge runs. */
  | { op: 'append'; messageId: string; partIndex: number; text: string }
  /** Replaces the message's parts from `from` to the end with `parts`, so the list may shrink. */
  | { op: 'parts'; messageId: string; from: number; parts: MobileMessagePart[] }
  /** Replaces every field of the detail except `messages` and `subChatId`. */
  | ({ op: 'state' } & MobileChatState)
  /** Ends the watch: read the chat again, and watch again if it is still shown. */
  | { op: 'resync' };
/** The JSON body of an `evt` frame; frames for one watch carry seq 1, 2, 3, ... with no gaps, but a
 * resync may repeat the seq of a frame that failed to send, so obey a resync at any seq. */
export type MobileChatEvent = { ops: MobileChatOp[] };
export type MobileDiffLine = {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  oldNo?: number;
  newNo?: number;
};
export type MobileChangedFile = {
  /** Relative to the chat's worktree. */
  path: string;
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  additions: number;
  deletions: number;
  hunks: { header: string; lines: MobileDiffLine[] }[];
  /** Why `hunks` is empty: a binary file, a file that may hold secrets, or no room left. */
  omitted?: 'binary' | 'secret' | 'size';
};
/** `truncated` is true when some content was left out to keep the answer small. */
export type MobileChatChanges = {
  additions: number;
  deletions: number;
  /** Every changed file, including any `files` leaves out; a binary-only change counts no lines. */
  fileCount: number;
  files: MobileChangedFile[];
  truncated: boolean;
};
type BotAndPeekResponses = MobileBotResponses & MobilePeekResponses;
export type MobileResponses = BotAndPeekResponses & {
  overview: MobileOverview;
  flows: MobileFlow[];
  flow: {
    flow: MobileFlow;
    runs: MobilePage<MobileRunSummary>;
    definition: MobileFlowDefinition | null;
  };
  run: MobileRun;
  startFlow: { id: string };
  setFlowEnabled: { ok: true };
  cancelRun: { ok: true };
  completeTask: { ok: true };
  continueTask: { ok: true };
  resumeNode: { ok: true };
  chats: MobilePage<MobileChatSummary>;
  /** Most recently active first. */
  projects: MobileProject[];
  chat: MobileChatDetail;
  /** A data URL, or null when the computer has no such picture to give. */
  chatPicture: { image: string | null };
  createChat: { chatId: string; subChatId: string };
  sendMessage: { ok: true };
  /** Not delivered when the turn can't take a message right now; the phone keeps it as a draft. */
  steerMessage: { outcome: 'delivered' | 'not-delivered' };
  stopChat: { ok: true };
  deleteChat: { ok: true };
  answerQuestion: { ok: true };
  respondPermission: { ok: true };
  approvePlan: { ok: true };
  composer: MobileComposer;
  updateComposer: MobileComposer;
  setMode: MobileComposer;
  setAccount: MobileComposer;
  /** `detail` is what `chat` returns; events for `sub` start at seq 1 and change that detail. */
  watchChat: { sub: string; detail: MobileChatDetail };
  unwatchChat: { ok: true };
  chatChanges: MobileChatChanges;
  /** A data URL, or null when the app has no icon. */
  appIcon: { image: string | null };
  appUnopened: { ok: true };
};

export const MOBILE_API_VERSION = 3;
/** The relay origin both ends dial out to: HTTPS with nothing but scheme, host and port, as an origin. */
const relayOrigin = z
  .url()
  .refine((value) => {
    const url = new URL(value);
    const bare = !url.username && !url.password && url.pathname === '/' && !url.search;
    return url.protocol === 'https:' && bare && !url.hash;
  }, 'Use the HTTPS address of the Frink relay.')
  .transform((value) => new URL(value).origin);
export const mobilePairingSchema = z.object({
  version: z.literal(MOBILE_API_VERSION),
  relay: relayOrigin,
  /** Public routing id on the relay: sha256 of the desktop's secret route key. */
  route: z.string().regex(/^[a-f0-9]{64}$/),
  /** The desktop's X25519 channel key, pinned by the phone; base64url, 32 bytes. */
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  machine: z.string().trim().min(1).max(80),
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type MobilePairing = z.infer<typeof mobilePairingSchema>;
/** The pairing QR is this link, so the iPhone Camera can open Frink straight onto confirming the Mac. */
export const MOBILE_PAIRING_LINK = 'frink-mobile://pair';
export function mobilePairingLink({ version, relay, route, key, machine, code }: MobilePairing) {
  const params = new URLSearchParams({ relay, route, key, machine, code, v: String(version) });
  return `${MOBILE_PAIRING_LINK}?${params}`;
}
/** The unvalidated fields of a pairing code in either form: the link above, or its JSON. */
export function mobilePairingFields(text: string): unknown {
  const link = `${MOBILE_PAIRING_LINK}?`;
  if (!text.startsWith(link)) return JSON.parse(text);
  const params = new URLSearchParams(text.slice(link.length));
  // `v` comes last, so a cut-off link has no version rather than a wrong one.
  const v = params.get('v');
  const field = (name: string) => params.get(name) ?? undefined;
  return {
    version: v ? Number(v) : undefined,
    relay: field('relay'),
    route: field('route'),
    key: field('key'),
    machine: field('machine'),
    code: field('code'),
  };
}
