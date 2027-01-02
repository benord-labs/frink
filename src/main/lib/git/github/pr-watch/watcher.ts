import log from 'electron-log';
import { getDatabase } from '../../../db';
import { getChatById } from '../../../db/repos/chats';
import { getPreference } from '../../../db/repos/composer-settings';
import { getProjectById } from '../../../db/repos/projects';
import {
  deletePendingPrWatch,
  findPrWatchByUrl,
  insertPrWatch,
  listPrWatchRows,
  type PrWatchRow,
  updatePrWatch,
  updatePrWatchIfUnchanged,
} from '../../../db/repos/pr-watches';
import { getSubAgentByTab } from '../../../db/repos/sub-agents';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { awaitsLimit } from '../../../limit-waits';
import { broadcastToRenderer, sendMessage } from '../../../socket/client';
import {
  subscribePrLinked,
  subscribeSessionCompletions,
} from '../../../socket/streaming/live-stream/completion-events';
import { continuationAfterMerge, prNumberOf, promisesAfterMerge } from './continuation';
import { type DeliverDeps, type Delivery, deliverWake, isMidWork } from './deliver';
import { isChatsOwnPr, projectRepo } from './eligibility';
import {
  type Evaluation,
  evaluateWatch,
  initialWatchState,
  STALE_MS,
  type WatchSnapshot,
  WatchSnapshotSchema,
  type WatchState,
  WatchStateSchema,
} from './evaluate';
import {
  type BaseChecks,
  GhReadError,
  markBotReviews,
  type PrRead,
  readBaseChecks,
  readPullRequest,
  readViewer,
  repoOfPrUrl,
} from './read';

/** Settings switch: watch PRs agents open (default on). */
export const AUTO_WATCH_PREFERENCE = 'prWatch.autoWatch';
const SWEEP_MS = Number(process.env.FRINK_PR_WATCH_SWEEP_MS) || 2 * 60_000;
/** After a watched chat's turn ends, look again once it has had time to go quiet. */
const RECHECK_MS = Math.min(15_000, SWEEP_MS);
/** Coming back to Frink's window looks for merges at most this often. */
const FOCUS_GAP_MS = 10_000;
/** Enough of the transcript to hold the last reply, what it answered and any unread updates. */
const TAIL_MESSAGES = 8;
const NO_BASE_CHECKS: BaseChecks = { failing: [], pending: [] };
/** A reply in a shape Frink does not recognise, e.g. after a gh upgrade. */
const UNREADABLE = "Frink couldn't read this pull request's details from GitHub.";

const NOTES = {
  stale: 'No push for 3 days, so Frink stopped watching.',
  archived: 'The chat was archived, so Frink stopped watching.',
  noLogin: "This chat's login was removed. Choose a login for it and Frink sends the update.",
  notStarted: "The agent didn't start on Frink's last update. Resume watching to send it again.",
};

type PatchFor = (result: Evaluation, snapshot: (note?: string) => string) => SavePatch | null;
type SavePatch = Partial<Pick<PrWatchRow, 'status' | 'state' | 'snapshot'>>;

/** What each way a send can end does to the watch. News stays untold until a send lands. */
const AFTER_DELIVERY: Record<Delivery, PatchFor> = {
  delivered: (result, snapshot) => ({ state: JSON.stringify(result.next), snapshot: snapshot() }),
  held: (result, snapshot) => ({ state: JSON.stringify(result.progress), snapshot: snapshot() }),
  'no-login': (result, snapshot) => ({
    state: JSON.stringify(result.progress),
    snapshot: snapshot(NOTES.noLogin),
  }),
  'not-started': (_result, snapshot) => ({
    status: 'paused',
    snapshot: snapshot(NOTES.notStarted),
  }),
  archived: (_result, snapshot) => ({ status: 'ended', snapshot: snapshot(NOTES.archived) }),
  changed: () => null,
};

export type PrWatcherDeps = Omit<DeliverDeps, 'completedSince'> & {
  readPullRequest: typeof readPullRequest;
  markBotReviews: typeof markBotReviews;
  readBaseChecks: typeof readBaseChecks;
  readViewer: typeof readViewer;
  broadcast: () => void;
  now: () => number;
};

const defaultDeps: PrWatcherDeps = {
  db: getDatabase,
  readPullRequest,
  markBotReviews,
  readBaseChecks,
  readViewer,
  sendMessage,
  // Lazy: the mobile domain reaches the tRPC callers, which reach this module.
  isBusy: async (subChatId) => (await import('../../../mobile/domain/chat')).subChatBusy(subChatId),
  awaitsLimit: (subChatId) => awaitsLimit(subChatId),
  broadcast: () => broadcastToRenderer('pr-watch:changed', {}),
  now: Date.now,
};

export function parseSnapshot(raw: string | null): WatchSnapshot | null {
  if (!raw) return null;
  return WatchSnapshotSchema.safeParse(JSON.parse(raw)).data ?? null;
}

function withNote(row: PrWatchRow, note: string): string {
  const previous = parseSnapshot(row.snapshot);
  const base = previous ?? {
    number: prNumberOf(row.prUrl),
    title: '',
    phase: 'pending',
    failing: [],
    ignored: [],
  };
  return JSON.stringify({ ...base, note });
}

/** A review this account's role check cannot vouch for may still be from an installed bot. */
function hasUnvettedReview(read: PrRead, state: WatchState, viewer: string): boolean {
  return read.reviews.some(
    (review) =>
      !review.trusted &&
      review.author !== viewer &&
      review.at >= state.reviewsThrough &&
      review.body.trim() !== '',
  );
}

type Fetched = { read: PrRead; base: BaseChecks } | { error: string };

/** Watches PRs that chats opened and wakes the chat, idle, when CI fails, it conflicts, a review
 * lands, or a merge the chat said it was waiting for happens. */
export class PrWatcher {
  private timer: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;
  private again = false;
  private unsubscribers: Array<() => void> = [];
  private lastFocusLook = 0;
  /** Links a read showed are not the chat's own, so later turns repeating them cost no read. */
  private readonly notOwn = new Set<string>();
  private readonly lastCompletion = new Map<string, number>();
  private readonly deliverDeps: DeliverDeps;

  constructor(private readonly deps: PrWatcherDeps = defaultDeps) {
    this.deliverDeps = {
      ...deps,
      completedSince: (subChatId, since) => (this.lastCompletion.get(subChatId) ?? 0) > since,
    };
  }

  start(): void {
    if (this.unsubscribers.length > 0) return;
    this.unsubscribers = [
      subscribeSessionCompletions(({ subChatId }) => this.noteCompletion(subChatId)),
      subscribePrLinked((linked) => {
        this.autoWatch(linked).catch((error) => log.warn('[pr-watch] auto-watch failed:', error));
      }),
    ];
    void this.sweep();
  }

  stop(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** A turn that ends after a read began makes that read stale; the chat may now be free too. */
  noteCompletion(subChatId: string): void {
    this.lastCompletion.set(subChatId, this.deps.now());
    const watched = (row: PrWatchRow) => row.subChatId === subChatId;
    if (listPrWatchRows(this.deps.db(), ['watching']).some(watched)) {
      setTimeout(() => void this.sweep(watched), RECHECK_MS).unref();
    }
  }

  /** Back in Frink's window, often from merging on GitHub: chats waiting on a merge look now. */
  noteFocus(): void {
    if (this.deps.now() - this.lastFocusLook < FOCUS_GAP_MS) return;
    this.lastFocusLook = this.deps.now();
    // Once per chat: one chat can have many watches, and its last messages can hold megabytes.
    const watched = new Set(
      listPrWatchRows(this.deps.db(), ['watching']).map(({ subChatId }) => subChatId),
    );
    const waiting = new Set([...watched].filter((id) => promisesAfterMerge(this.lastMessages(id))));
    if (waiting.size > 0) void this.sweep(({ subChatId }) => waiting.has(subChatId));
  }

  private lastMessages(subChatId: string) {
    return readTranscriptTail(this.deps.db(), subChatId, TAIL_MESSAGES)?.messages ?? [];
  }

  /** One sweep at a time; a request during one runs a full sweep after it. */
  sweep(filter?: (row: PrWatchRow) => boolean): Promise<void> {
    if (this.sweeping) {
      this.again = true;
      return this.sweeping;
    }
    this.sweeping = this.runSweep(filter).finally(() => {
      this.sweeping = null;
      if (this.again) {
        this.again = false;
        void this.sweep();
      }
    });
    return this.sweeping;
  }

  /** Records a just-linked PR as pending; a sweep decides from GitHub whether it is the chat's own,
   * retrying until GitHub answers, and that first read is the baseline. */
  async autoWatch(input: { chatId: string; subChatId: string; prUrl: string }): Promise<void> {
    const db = this.deps.db();
    if (getPreference<boolean>(db, AUTO_WATCH_PREFERENCE) === false) return;
    // Nobody asked a sub-agent to go on; its parent gets the watch once it names the PR itself.
    if (getSubAgentByTab(db, input.subChatId)) return;
    if (this.notOwn.has(`${input.chatId} ${input.prUrl}`) || findPrWatchByUrl(db, input.prUrl))
      return;
    const repo = (await this.chatOrigin(input.chatId))?.repo;
    if (repo && repo.toLowerCase() !== repoOfPrUrl(input.prUrl)?.toLowerCase()) return;
    const state = JSON.stringify(initialWatchState(this.deps.now(), true));
    const row = insertPrWatch(db, { ...input, status: 'pending', state });
    if (row) await this.sweep((watch) => watch.id === row.id);
  }

  /** Stop, or resume with a clean slate: a PR that is red right now wakes the agent at once. */
  async setWatching(id: string, watching: boolean): Promise<boolean> {
    const db = this.deps.db();
    const state = JSON.stringify(initialWatchState(this.deps.now(), false));
    const changed = watching
      ? updatePrWatch(db, id, ['paused', 'stopped'], { status: 'watching', state })
      : updatePrWatch(db, id, ['watching', 'paused'], { status: 'stopped' });
    if (!changed) return false;
    this.deps.broadcast();
    if (watching) await this.sweep((row) => row.id === id);
    else this.refreshTimer();
    return true;
  }

  /** The interval runs only while something is watched or waiting to be. */
  private refreshTimer(): void {
    const active = listPrWatchRows(this.deps.db(), ['watching', 'pending']).length > 0;
    if (active && !this.timer) {
      this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
      this.timer.unref();
    } else if (!active && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async runSweep(filter?: (row: PrWatchRow) => boolean): Promise<void> {
    const all = listPrWatchRows(this.deps.db(), ['watching', 'pending']);
    const rows = all.filter(filter ?? (() => true));
    try {
      if (rows.length === 0) return;
      let viewer: string;
      try {
        viewer = await this.deps.readViewer();
      } catch (error) {
        const message = error instanceof GhReadError ? error.message : UNREADABLE;
        for (const row of rows) this.save(row, { snapshot: withNote(row, message) });
        return;
      }
      const bases = new Map<string, Promise<BaseChecks>>();
      for (const row of rows) await this.check(row, viewer, bases);
    } catch (error) {
      log.warn('[pr-watch] sweep failed:', error);
    } finally {
      this.refreshTimer();
    }
  }

  private async fetch(
    row: PrWatchRow,
    state: WatchState,
    viewer: string,
    bases: Map<string, Promise<BaseChecks>>,
  ): Promise<Fetched> {
    try {
      let read = await this.deps.readPullRequest(row.prUrl);
      if (hasUnvettedReview(read, state, viewer)) read = await this.deps.markBotReviews(read);
      // A merged stack's base branch may be gone, and nothing is left to compare against it.
      if (read.state !== 'OPEN') return { read, base: NO_BASE_CHECKS };
      const key = `${read.repo}@${read.baseRef}`;
      let base = bases.get(key);
      if (!base) {
        base = this.deps.readBaseChecks(read.repo, read.baseRef);
        bases.set(key, base);
      }
      return { read, base: await base };
    } catch (error) {
      return { error: error instanceof GhReadError ? error.message : UNREADABLE };
    }
  }

  private async check(
    row: PrWatchRow,
    viewer: string,
    bases: Map<string, Promise<BaseChecks>>,
  ): Promise<void> {
    const readAt = this.deps.now();
    const state = WatchStateSchema.parse(JSON.parse(row.state));
    const fetched = await this.fetch(row, state, viewer, bases);
    if ('error' in fetched) {
      // A pending link keeps retrying quietly until GitHub answers, then gives up with the watch.
      if (row.status !== 'pending') this.save(row, { snapshot: withNote(row, fetched.error) });
      else if (this.deps.now() - state.startedAt > STALE_MS)
        deletePendingPrWatch(this.deps.db(), row);
      return;
    }
    const watching = row.status === 'pending' ? await this.promote(row, fetched.read, viewer) : row;
    if (watching) await this.apply(watching, state, fetched, readAt, viewer);
  }

  /** When and where the chat began; null once it is archived or gone. */
  private async chatOrigin(chatId: string) {
    const db = this.deps.db();
    const chat = await getChatById(db, chatId);
    if (!chat?.createdAt || chat.archivedAt) return null;
    const project = chat.projectId ? await getProjectById(db, chat.projectId) : null;
    return { createdAt: chat.createdAt, repo: projectRepo(project) };
  }

  /** A pending link is watched once a read shows it is the chat's own PR; anyone else's is dropped. */
  private async promote(row: PrWatchRow, read: PrRead, viewer: string) {
    const db = this.deps.db();
    const origin = await this.chatOrigin(row.chatId);
    if (!origin || !isChatsOwnPr(read, viewer, origin)) {
      if (origin) this.notOwn.add(`${row.chatId} ${row.prUrl}`);
      deletePendingPrWatch(db, row);
      return null;
    }
    if (!updatePrWatchIfUnchanged(db, row, { status: 'watching' })) return null;
    return { ...row, status: 'watching' as const };
  }

  private async apply(
    row: PrWatchRow,
    state: WatchState,
    { read, base }: { read: PrRead; base: BaseChecks },
    readAt: number,
    viewer: string,
  ): Promise<void> {
    const result = evaluateWatch(state, read, base, viewer, this.deps.now());
    const snapshot = (note?: string) =>
      JSON.stringify(note ? { ...result.snapshot, note } : result.snapshot);
    if (result.end === 'merged') {
      await this.applyMerge(row, state, read, result, readAt);
    } else if (result.end) {
      const note = result.end === 'stale' ? NOTES.stale : undefined;
      this.save(row, {
        status: 'ended',
        state: JSON.stringify(result.next),
        snapshot: snapshot(note),
      });
    } else if (result.pause) {
      this.save(row, { status: 'paused', snapshot: snapshot(result.pause) });
    } else if (result.news.length === 0) {
      this.save(row, { state: JSON.stringify(result.next), snapshot: snapshot() });
    } else {
      const delivery = await deliverWake(this.deliverDeps, row, state, read, result, readAt);
      const patch = AFTER_DELIVERY[delivery](result, snapshot);
      if (patch) this.save(row, patch);
    }
  }

  /** A merge ends the watch, after telling a chat whose last reply was waiting for it. */
  private async applyMerge(
    row: PrWatchRow,
    state: WatchState,
    read: PrRead,
    result: Evaluation,
    readAt: number,
  ): Promise<void> {
    const db = this.deps.db();
    const snapshot = JSON.stringify(result.snapshot);
    const age = read.mergedAt
      ? this.deps.now() - Date.parse(read.mergedAt)
      : Number.POSITIVE_INFINITY;
    if (age > STALE_MS) return this.save(row, { status: 'ended', snapshot });
    // The saved reply is unfinished mid-work, so only an idle chat shows what it waits for.
    if (await isMidWork(this.deps, row.subChatId)) return this.save(row, { snapshot });
    const chatRows = listPrWatchRows(db).filter((other) => other.subChatId === row.subChatId);
    const plan = continuationAfterMerge(this.lastMessages(row.subChatId), row, chatRows);
    if (plan === null) return this.save(row, { status: 'ended', snapshot });
    const merged = (other: PrWatchRow) =>
      other.id === row.id || parseSnapshot(other.snapshot)?.phase === 'merged';
    if (plan === 'wait' || !plan.awaits.every(merged)) return this.save(row, { snapshot });
    const prs = plan.awaits
      .map(({ prUrl }) => ({ number: prNumberOf(prUrl), url: prUrl }))
      .sort((a, b) => a.number - b.number);
    const news: Evaluation = { ...result, news: [{ kind: 'merged', prs }] };
    const delivery = await deliverWake(this.deliverDeps, row, state, read, news, readAt);
    const patch =
      delivery === 'delivered'
        ? { status: 'ended' as const, snapshot }
        : AFTER_DELIVERY[delivery](news, (note) => JSON.stringify({ ...result.snapshot, note }));
    if (!patch) return;
    // One message speaks for every PR it names, so none of them may send it again.
    if (patch.status) {
      for (const other of plan.awaits.filter(({ id }) => id !== row.id)) {
        updatePrWatch(db, other.id, ['watching'], {
          status: patch.status,
          ...(patch.status === 'paused' && { snapshot: withNote(other, NOTES.notStarted) }),
        });
      }
    }
    this.save(row, patch);
  }

  /** Writes only over the row this sweep read, so a Stop or Resume since then always wins. */
  private save(row: PrWatchRow, patch: SavePatch) {
    const visible = patch.status !== undefined || (patch.snapshot ?? row.snapshot) !== row.snapshot;
    if (updatePrWatchIfUnchanged(this.deps.db(), row, patch) && visible) this.deps.broadcast();
  }
}

let watcher: PrWatcher | null = null;

export function getPrWatcher(): PrWatcher {
  watcher ??= new PrWatcher();
  return watcher;
}

/** Boot: resumes saved watches and starts listening for PRs that turns link. */
export function startPrWatcher(): void {
  getPrWatcher().start();
}
