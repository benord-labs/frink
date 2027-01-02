import { answersOneShots } from '../../../shared/lib/ai-providers';
import { limitWaitCopy } from '../../../shared/lib/limit-wait';
import type { Brief, BriefLine, BriefRow } from '../../../shared/types/brief';
import type { LimitWait } from '../../../shared/types/limit-wait';
import { findApprovablePlan, type PlanMessageLike } from '../../../shared/types/plan';
import type { MobileQuestion } from '../../../shared/types/remote/mobile';
import type { TrayTarget } from '../../../shared/types/tray';
import { buildTrayModel, chatIdsIn, type TrayRow } from '../../windows/tray/model';
import { readTrayLive, readTraySaved } from '../../windows/tray/sources';
import { botBriefRows } from '../bot';
import { getDatabase } from '../db';
import { getActiveFlowRunForSubChat, listChatIdsWithActiveFlowRun } from '../db/repos/flow-runs';
import { listPrWatchRows } from '../db/repos/pr-watches';
import { type NewestReply, newestReplies, readTranscriptTail } from '../db/repos/sub-chat-messages';
import { listAwaitingApprovals } from '../db/repos/task-queries/work-queue-overview-filter';
import { getTaskById } from '../db/repos/tasks';
import { parseSnapshot } from '../git/github/pr-watch';
import { awaitsLimit, listLimitWaits } from '../limit-waits';
import { subChatActivity } from '../mobile/domain/chat';
import { executionReady } from '../mobile/domain/context';
import { mobileQuestions } from '../mobile/domain/questions';
import { clip, DETAIL_CHARS, findAsk, openingLine, plainLine } from './asks';
import { listOpenTabs, type OpenTab } from './open-tabs';
import { hashText, readClosedAt, readStoredRows, replyKey, type StoredRow } from './store';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** As much of a chat as approving a plan reads. */
const PLAN_MESSAGES = 50;
const PLAN_CHARS = 1_500;
/** A scheduled Flow names each run's chat after the Flow and the time it started. */
export const RUN_TIME = /\s+\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

export { listOpenTabs, type OpenTab };

export const APPROVE_PLAN = 'Approve the plan';

/** How a row is answered. */
type RowAction =
  | { kind: 'send' }
  | { kind: 'plan'; planId: string }
  | { kind: 'question'; pending: MobileQuestion }
  | { kind: 'open' };

/** A row as shown, with what answering it and writing it in plain words need. */
export type GatheredRow = {
  row: BriefRow;
  action: RowAction;
  taskId: string | null;
  /** Set when a Claude login can still write this row: the login, and the text to write from. */
  unwritten?: { accountId: string; text: string };
};

type Db = ReturnType<typeof getDatabase>;
export type Tab = OpenTab & { reply: NewestReply };
type Stored = Record<string, StoredRow>;
/** Tabs stopped at their usage limit, by tab. */
type Waits = Map<string, LimitWait>;

export function withReplies(db: Db, tabs: OpenTab[]): Tab[] {
  const replies = newestReplies(
    db,
    tabs.map((tab) => tab.id),
  );
  return tabs.flatMap((tab) => {
    const reply = replies.get(tab.id);
    return reply ? [{ ...tab, reply }] : [];
  });
}

/** Names the exact question asked, since one task can ask again under the same id. */
export function questionKey(pending: MobileQuestion) {
  const textHash = hashText(JSON.stringify([pending.title, pending.questions]));
  return { messageId: pending.id, textHash };
}

export function rowOf(tab: OpenTab) {
  const chat: TrayTarget = { chatId: tab.chatId, subChatId: tab.id };
  const target: TrayTarget = tab.isBotHome ? { view: 'bot' } : chat;
  return {
    chatId: tab.chatId,
    subChatId: tab.id,
    chat: tab.chat,
    project: tab.project,
    since: tab.at,
    target,
  };
}

/** Null for several questions at once: those are answered together, in Frink. */
async function questionRow(tab: OpenTab): Promise<GatheredRow | null> {
  const [pending] = await mobileQuestions(tab.chatId, tab.id, tab.taskId);
  if (!pending || pending.questions.length > 1) return null;
  const [question] = pending.questions;
  const row: BriefRow = {
    ...rowOf(tab),
    key: `question:${tab.id}:${pending.id}`,
    kind: 'question',
    title: question?.question ?? pending.title,
    why: question && pending.source === 'parked' ? pending.title : null,
    options: question?.options.map((option) => option.label) ?? [],
    reply: questionKey(pending),
  };
  return { row, action: { kind: 'question', pending }, taskId: tab.taskId };
}

function writtenLine(tab: Tab, row: BriefRow, stored: Stored) {
  const known = stored[tab.id];
  return known?.textHash === row.reply?.textHash ? known?.line : undefined;
}

/** The chat's own Claude login, or null when its provider cannot answer Frink's questions. */
export const claudeLoginOf = ({ accountId, provider }: Tab): string | null =>
  answersOneShots(provider) ? accountId : null;

/** False for a Claude chat whose login was deleted: its words must not reach a different one. */
export const canSend = ({ accountId, provider }: Tab): boolean =>
  accountId !== null || !answersOneShots(provider);

/** The row in its plain words when they are written, or marked for its login to write. */
function inPlainWords(tab: Tab, row: BriefRow, text: string, stored: Stored) {
  const line = writtenLine(tab, row, stored);
  // A plan keeps its own answer, because that exact answer approves it.
  const own =
    row.kind === 'plan'
      ? { options: row.options }
      : { asked: row.title, before: undefined, after: undefined };
  if (line) return { row: { ...row, ...line, ...own } };
  const accountId = claudeLoginOf(tab);
  return accountId ? { row, unwritten: { accountId, text } } : { row };
}

function planRow(db: Db, tab: Tab, stored: Stored): GatheredRow | null {
  if (tab.mode !== 'plan' || subChatActivity(tab.id) !== 'idle') return null;
  const messages = readTranscriptTail(db, tab.id, PLAN_MESSAGES)?.messages ?? [];
  // SAFETY: both types describe the same stored transcript message.
  const plan = findApprovablePlan(messages as PlanMessageLike[], true);
  if (!plan?.planId) return null;
  const heading = plan.planText.split('\n').map(plainLine).find(Boolean);
  const row: BriefRow = {
    ...rowOf(tab),
    key: `plan:${tab.id}:${plan.planId}`,
    kind: 'plan',
    title: 'Has a plan for you to review',
    why: heading ? clip(heading, DETAIL_CHARS) : null,
    options: [APPROVE_PLAN],
    reply: replyKey(tab.reply),
  };
  return {
    ...inPlainWords(tab, row, plan.planText.slice(0, PLAN_CHARS), stored),
    action: { kind: 'plan', planId: plan.planId },
    taskId: tab.taskId,
  };
}

function askRow(tab: Tab, stored: Stored): GatheredRow | null {
  // A chat parked on background work can still ask; one that is responding has moved on.
  if (tab.reply.role !== 'assistant' || subChatActivity(tab.id) === 'running') return null;
  const ask = findAsk(tab.reply.text);
  if (!ask) return null;
  const row: BriefRow = {
    ...rowOf(tab),
    ...ask,
    key: `ask:${tab.id}`,
    kind: 'ask',
    reply: replyKey(tab.reply),
  };
  return {
    ...inPlainWords(tab, row, tab.reply.text, stored),
    action: { kind: 'send' },
    taskId: tab.taskId,
  };
}

/** Why a chat is stopped at its usage limit, and what Frink does next. */
function limitText(wait: LimitWait): string {
  const copy = limitWaitCopy(wait, Date.now(), process.platform === 'darwin');
  // No copy means the chat moved to another login since.
  return (
    copy?.line ??
    "Stopped at a usage limit. It is on another login now, so it won't carry on by itself."
  );
}

/** Why each stopped chat is stopped, and what Frink does next, by tab. */
export const waitLines = (): Map<string, string> =>
  new Map(listLimitWaits().map((wait) => [wait.subChatId, limitText(wait)]));

/** The same for a chat that has only just stopped, whose wait may still be being recorded. */
export async function waitLineOf(subChatId: string): Promise<string | null> {
  await awaitsLimit(subChatId);
  return waitLines().get(subChatId) ?? null;
}

/** A chat stopped at its usage limit that Frink will not carry on, so the person has to. */
function limitRow(tab: Tab, wait: LimitWait): GatheredRow {
  const { messageId } = tab.reply;
  const row: BriefRow = {
    ...rowOf(tab),
    key: `limit:${tab.id}`,
    kind: 'review',
    title: limitText(wait),
    why: null,
    options: [],
    // One limit notice reads like the next, so only its message tells them apart.
    reply: { messageId, textHash: hashText(messageId) },
  };
  return { row, action: { kind: 'open' }, taskId: tab.taskId };
}

async function reviewRow(db: Db, wait: TrayRow, tab: OpenTab | undefined): Promise<GatheredRow> {
  const chat = 'chatId' in wait.target ? wait.target : null;
  const { project, at } = tab ?? { project: null, at: await waitingSince(db, wait.key) };
  const row: BriefRow = {
    key: wait.key,
    kind: 'review',
    chatId: chat?.chatId ?? null,
    subChatId: chat?.subChatId ?? null,
    chat: wait.title,
    project,
    title: wait.detail,
    why: wait.approval?.command ?? null,
    options: [],
    since: at,
    reply: null,
    target: wait.target,
  };
  return { row, action: { kind: 'open' }, taskId: null };
}

/** What the menu bar lists as waiting: answered here when it can be, otherwise opened in Frink. */
async function waitingRow(db: Db, wait: TrayRow, open: OpenTab[], stored: Stored, limits: Waits) {
  const chat = 'chatId' in wait.target ? wait.target : null;
  const tabs = open.filter(
    (tab) => tab.chatId === chat?.chatId && (chat.subChatId ?? tab.id) === tab.id,
  );
  for (const tab of wait.key.startsWith('permission:') ? [] : tabs) {
    const [read] = withReplies(db, [tab]);
    // A change asked of the plan may be what waits for the limit, so the plan is not approved here.
    const planTab = limits.has(tab.id) ? undefined : read;
    const row = (await questionRow(tab)) ?? (planTab ? planRow(db, planTab, stored) : null);
    if (row) return row;
  }
  return reviewRow(db, wait, tabs[0]);
}

/** When a wait that is not one chat began: a Flow approval, or a task in the Work Queue. */
async function waitingSince(db: Db, key: string): Promise<number> {
  const id = key.slice(key.indexOf(':') + 1);
  const since = key.startsWith('approval:')
    ? listAwaitingApprovals(db).find((approval) => approval.flowRunId === id)?.waitingSince
    : (await getTaskById(db, id))?.createdAt;
  return since?.getTime() ?? Date.now();
}

/** Watched pull requests that are ready to merge, as rows that open their chat. */
function readyPullRequests(db: Db, open: OpenTab[]): GatheredRow[] {
  return listPrWatchRows(db, ['watching']).flatMap((watch) => {
    const snapshot = parseSnapshot(watch.snapshot);
    const tab = open.find(({ id }) => id === watch.subChatId);
    if (snapshot?.phase !== 'ready' || !tab) return [];
    const row: BriefRow = {
      ...rowOf(tab),
      key: `pr:${watch.id}`,
      kind: 'review',
      title: `Pull request #${snapshot.number} is ready to merge`,
      why: snapshot.title,
      options: [],
      reply: null,
    };
    return [{ row, action: { kind: 'open' }, taskId: null }];
  });
}

function lineOf(tab: Tab, title: string, detail: string): BriefLine {
  const { role, messageId } = tab.reply;
  // A chat whose last message is the person's own opens at its end, which is where that message is.
  const at = role === 'assistant' ? { messageId } : {};
  const target = { chatId: tab.chatId, subChatId: tab.id, ...at };
  return { key: `done:${tab.id}`, title, detail, target };
}

type LimitedTab = { tab: Tab; limit: LimitWait };

/** A chat Frink carries on by itself once its usage limit resets. */
function carryOnLine({ tab, limit }: LimitedTab): BriefLine {
  return { ...lineOf(tab, tab.chat, limitText(limit)), key: `limit:${tab.id}` };
}

/** Finished chats, with the runs of one scheduled or same-named chat folded into a quiet line. */
function foldRepeats(done: Tab[]): Pick<Brief, 'finished' | 'quiet'> {
  const byName = new Map<string, Tab[]>();
  for (const tab of done) {
    const name = tab.chat.replace(RUN_TIME, '');
    byName.set(name, [...(byName.get(name) ?? []), tab]);
  }
  const folded: Pick<Brief, 'finished' | 'quiet'> = { finished: [], quiet: [] };
  for (const [name, [newest, ...rest]] of byName) {
    if (!newest) continue;
    const runs = rest.length + 1;
    if (runs > 1 || newest.chat !== name) {
      const detail = `Ran ${runs === 1 ? 'once' : `${runs} times`}, nothing needed`;
      folded.quiet.push(lineOf(newest, name, detail));
    } else {
      folded.finished.push(lineOf(newest, name, openingLine(newest.reply.text)));
    }
  }
  return folded;
}

/** Rows for the tabs nobody is waiting on elsewhere, and the tabs that simply finished or that
 * carry on by themselves. */
async function readTabs(db: Db, tabs: Tab[], stored: Stored, limits: Waits) {
  const rows: GatheredRow[] = [];
  const finished: Tab[] = [];
  const carryingOn: LimitedTab[] = [];
  const flowChats = new Set(await listChatIdsWithActiveFlowRun(db));
  for (const tab of tabs) {
    // A live run answers for its own chats, and lists what it waits for in the Work Queue.
    if (flowChats.has(tab.chatId) && (await getActiveFlowRunForSubChat(db, tab.id))) continue;
    const limit = limits.get(tab.id);
    if (limit?.state === 'waiting') {
      carryingOn.push({ tab, limit });
      continue;
    }
    const row = limit ? limitRow(tab, limit) : (planRow(db, tab, stored) ?? askRow(tab, stored));
    if (row) rows.push(row);
    else if (subChatActivity(tab.id) === 'idle') finished.push(tab);
  }
  return { rows, finished, carryingOn };
}

/** What one chat waits for now: an answer, or its plan to be approved. */
export async function rowOfTab(tab: OpenTab): Promise<GatheredRow | null> {
  const db = getDatabase();
  const question = await questionRow(tab);
  const [read] = question ? [] : withReplies(db, [tab]);
  if (!read) return question;
  const stored = readStoredRows();
  return planRow(db, read, stored) ?? askRow(read, stored);
}

/** What one tab waits for now. */
type TabWait = {
  /** As the brief would list it. */
  entry: GatheredRow | null;
  /** The person put it aside in the brief. */
  isDismissed: boolean;
  /** Frink takes it up again by itself, for example once a usage limit is over. */
  isCarryingOn: boolean;
};

/** A message from outside is refused while a Flow runs the tab, so its question is answered there. */
async function openedInFlow(db: Db, entry: GatheredRow | null): Promise<GatheredRow | null> {
  if (entry?.action.kind !== 'send' || !entry.row.subChatId) return entry;
  if (!(await getActiveFlowRunForSubChat(db, entry.row.subChatId))) return entry;
  return { ...entry, row: { ...entry.row, kind: 'review', options: [] }, action: { kind: 'open' } };
}

export async function waitsOfTabs(tabs: OpenTab[]): Promise<Map<string, TabWait>> {
  const db = getDatabase();
  const stored = readStoredRows();
  const limits: Waits = new Map(listLimitWaits().map((wait) => [wait.subChatId, wait]));
  const live = readTrayLive(executionReady());
  const saved = await readTraySaved(chatIdsIn(live, []));

  async function entryOf(tab: OpenTab): Promise<GatheredRow | null> {
    // The menu bar lists one wait for each chat, which may be that of another of its tabs.
    const own = live.permissions.filter(({ subChatId }) => subChatId === tab.id);
    const asking = own.length > 0 ? { ...live, permissions: own } : live;
    const { needs } = buildTrayModel(asking, saved, [], Date.now());
    const wait = needs.find(
      ({ target }) =>
        'chatId' in target &&
        target.chatId === tab.chatId &&
        (target.subChatId ?? tab.id) === tab.id,
    );
    if (wait) {
      const entry = await waitingRow(db, wait, [tab], stored, limits);
      const { row } = entry;
      // Some waits name only their chat, and this row has to lead to the tab it was asked for.
      const own = { key: `${row.key}:${tab.id}`, subChatId: tab.id };
      return row.subChatId ? entry : { ...entry, row: { ...row, ...own } };
    }
    const limit = limits.get(tab.id);
    if (!limit) return openedInFlow(db, await rowOfTab(tab));
    const [read] = limit.state === 'waiting' ? [] : withReplies(db, [tab]);
    return read ? limitRow(read, limit) : null;
  }

  const waits = new Map<string, TabWait>();
  for (const tab of tabs) {
    const entry = await entryOf(tab);
    const known = stored[tab.id];
    waits.set(tab.id, {
      entry,
      isDismissed:
        entry !== null && !!known?.dismissed && known.textHash === entry.row.reply?.textHash,
      isCarryingOn: entry === null && limits.get(tab.id)?.state === 'waiting',
    });
  }
  return waits;
}

const chatsOf = (rows: GatheredRow[]) => new Set(rows.map(({ row }) => row.chatId));

export type Gathered = {
  brief: Pick<Brief, 'working' | 'finished' | 'quiet'>;
  needs: GatheredRow[];
  older: GatheredRow[];
  /** Every tab that stopped in the last week and waits for nothing, but not scheduled runs. One whose
   * last message is the person's own stopped before it answered. */
  done: Tab[];
};

/** `listed` picks which of the finished tabs the brief lists. */
export async function gatherBrief(
  includeOlder: boolean,
  listed = (done: Tab[]) => done,
): Promise<Gathered> {
  const db = getDatabase();
  const now = Date.now();
  const weekAgo = now - WEEK_MS;
  const stored = readStoredRows();
  const live = readTrayLive(executionReady());
  const tray = buildTrayModel(live, await readTraySaved(chatIdsIn(live, [])), [], now);
  const open = listOpenTabs(db);
  const limits: Waits = new Map(listLimitWaits().map((wait) => [wait.subChatId, wait]));

  const waiting: GatheredRow[] = [];
  for (const wait of tray.needs) waiting.push(await waitingRow(db, wait, open, stored, limits));
  const waitingChats = chatsOf(waiting);
  const quiet = open.filter(
    (tab) =>
      !waitingChats.has(tab.chatId) &&
      (includeOlder || tab.at >= weekAgo || limits.get(tab.id)?.state === 'waiting'),
  );
  const { rows, finished, carryingOn } = await readTabs(db, withReplies(db, quiet), stored, limits);

  const wanted = [...waiting, ...rows].filter(({ row }) => {
    const known = row.subChatId ? stored[row.subChatId] : undefined;
    return !known?.dismissed || known.textHash !== row.reply?.textHash;
  });
  const needs = wanted.filter((entry) => entry.row.since >= weekAgo || waiting.includes(entry));
  const busy = new Set(live.working.map(({ chatId }) => chatId));
  const limited = carryingOn.filter(({ tab }) => !busy.has(tab.chatId));
  for (const { tab } of limited) busy.add(tab.chatId);
  const asking = chatsOf(needs);
  for (const ready of readyPullRequests(db, open)) {
    const { chatId } = ready.row;
    if (chatId && !asking.has(chatId) && !busy.has(chatId)) needs.push(ready);
  }

  for (const row of botBriefRows()) needs.push({ row, action: { kind: 'open' }, taskId: null });

  needs.sort((a, b) => b.row.since - a.row.since);

  const shown = chatsOf(needs);
  const doneSince = Math.max(readClosedAt() ?? now - DAY_MS, weekAgo);
  const done = finished.filter((tab) => tab.at > weekAgo && !shown.has(tab.chatId));
  return {
    needs,
    done: done.filter(({ chat }) => !RUN_TIME.test(chat)),
    older: wanted.filter((entry) => !needs.includes(entry)),
    brief: {
      working: [
        ...tray.working
          .filter(({ target }) => 'chatId' in target && !shown.has(target.chatId))
          .map(({ key, title, detail, target }) => ({ key, title, detail, target })),
        ...limited.map(carryOnLine),
      ],
      ...foldRepeats(
        listed(done).filter(({ at, reply }) => at > doneSince && reply.role === 'assistant'),
      ),
    },
  };
}
