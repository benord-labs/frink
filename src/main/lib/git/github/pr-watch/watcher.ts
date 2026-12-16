import { createHash } from 'node:crypto';
import log from 'electron-log';
import { getDatabase } from '../../../db';
import { getChatById } from '../../../db/repos/chats';
import { getPreference } from '../../../db/repos/composer-settings';
import { getActiveFlowRunForSubChat } from '../../../db/repos/flow-runs';
import {
  findPrWatchByUrl,
  insertPrWatch,
  listPrWatchRows,
  type PrWatchRow,
  updatePrWatch,
} from '../../../db/repos/pr-watches';
import { broadcastToRenderer, sendMessage } from '../../../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../../../socket/execution/send-admission';
import {
  subscribePrLinked,
  subscribeSessionCompletions,
} from '../../../socket/streaming/live-stream/completion-events';
import {
  type Evaluation,
  evaluateWatch,
  initialWatchState,
  type WatchSnapshot,
  WatchSnapshotSchema,
  type WatchState,
  WatchStateSchema,
} from './evaluate';
import { buildWakeMessage } from './message';
import {
  type BaseChecks,
  GhReadError,
  markBotReviews,
  type PrRead,
  readBaseChecks,
  readPullRequest,
  readViewer,
} from './read';

/** Settings switch: watch PRs agents open (default on). */
export const AUTO_WATCH_PREFERENCE = 'prWatch.autoWatch';
const SWEEP_MS = Number(process.env.FRINK_PR_WATCH_SWEEP_MS) || 2 * 60_000;
/** After a watched chat's turn ends, look again once it has had time to go quiet. */
const RECHECK_MS = Math.min(15_000, SWEEP_MS);
/** A PR stamped this long before the chat began still counts as opened by it (clock skew). */
const CLOCK_SKEW_MS = 60_000;
/** A reply in a shape Frink does not recognise, e.g. after a gh upgrade. */
const UNREADABLE = "Frink couldn't read this pull request's details from GitHub.";

const END_NOTES: Partial<Record<NonNullable<Evaluation['end']> | 'archived', string>> = {
  stale: 'No push for 3 days, so Frink stopped watching.',
  archived: 'The chat was archived, so Frink stopped watching.',
};

export type PrWatcherDeps = {
  db: typeof getDatabase;
  readPullRequest: typeof readPullRequest;
  markBotReviews: typeof markBotReviews;
  readBaseChecks: typeof readBaseChecks;
  readViewer: typeof readViewer;
  sendMessage: typeof sendMessage;
  isBusy: (subChatId: string) => Promise<boolean>;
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
  broadcast: () => broadcastToRenderer('pr-watch:changed', {}),
  now: Date.now,
};

export function parseSnapshot(raw: string | null): WatchSnapshot | null {
  if (!raw) return null;
  return WatchSnapshotSchema.safeParse(JSON.parse(raw)).data ?? null;
}

function withNote(row: PrWatchRow, note: string): string {
  const number = Number(row.prUrl.match(/\/pull\/(\d+)/)?.[1] ?? 0);
  const previous = parseSnapshot(row.snapshot);
  const base = previous ?? { number, title: '', phase: 'pending', failing: [], ignored: [] };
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

type Delivery = 'delivered' | 'held' | 'archived';

/** Watches PRs that chats opened and wakes the chat, idle, when CI fails, it conflicts or a review lands. */
export class PrWatcher {
  private timer: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;
  private again = false;
  private unsubscribers: Array<() => void> = [];
  private readonly lastCompletion = new Map<string, number>();

  constructor(private readonly deps: PrWatcherDeps = defaultDeps) {}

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

  async autoWatch(input: { chatId: string; subChatId: string; prUrl: string }): Promise<void> {
    const db = this.deps.db();
    if (getPreference<boolean>(db, AUTO_WATCH_PREFERENCE) === false) return;
    if (findPrWatchByUrl(db, input.prUrl)) return;
    const chat = await getChatById(db, input.chatId);
    if (!chat?.createdAt || chat.archivedAt) return;
    try {
      const [read, viewer] = await Promise.all([
        this.deps.readPullRequest(input.prUrl),
        this.deps.readViewer(),
      ]);
      // Only a PR this account opened after the chat began is the chat's own work.
      const opened = Date.parse(read.createdAt) >= chat.createdAt.getTime() - CLOCK_SKEW_MS;
      if (read.state !== 'OPEN' || read.author !== viewer || !opened) return;
    } catch {
      return; // No gh, or signed out: nothing to watch with.
    }
    const state = JSON.stringify(initialWatchState(this.deps.now(), true));
    const row = insertPrWatch(db, { ...input, status: 'watching', state });
    if (!row) return;
    this.deps.broadcast();
    await this.sweep((watch) => watch.id === row.id);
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

  /** The interval runs only while something is watched. */
  private refreshTimer(): void {
    const active = listPrWatchRows(this.deps.db(), ['watching']).length > 0;
    if (active && !this.timer) {
      this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
      this.timer.unref();
    } else if (!active && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async runSweep(filter?: (row: PrWatchRow) => boolean): Promise<void> {
    const rows = listPrWatchRows(this.deps.db(), ['watching']).filter(filter ?? (() => true));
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

  private async check(
    row: PrWatchRow,
    viewer: string,
    bases: Map<string, Promise<BaseChecks>>,
  ): Promise<void> {
    const readAt = this.deps.now();
    const state = WatchStateSchema.parse(JSON.parse(row.state));
    let read: PrRead;
    let base: BaseChecks;
    try {
      read = await this.deps.readPullRequest(row.prUrl);
      if (hasUnvettedReview(read, state, viewer)) read = await this.deps.markBotReviews(read);
      const key = `${read.repo}@${read.baseRef}`;
      let baseRead = bases.get(key);
      if (!baseRead) {
        baseRead = this.deps.readBaseChecks(read.repo, read.baseRef);
        bases.set(key, baseRead);
      }
      base = await baseRead;
    } catch (error) {
      const note = error instanceof GhReadError ? error.message : UNREADABLE;
      this.save(row, { snapshot: withNote(row, note) });
      return;
    }
    const result = evaluateWatch(state, read, base, viewer, this.deps.now());
    const next = JSON.stringify(result.next);
    const snapshot = (note?: string) =>
      JSON.stringify(note ? { ...result.snapshot, note } : result.snapshot);
    if (result.end) {
      this.save(row, {
        status: 'ended',
        state: next,
        snapshot: snapshot(END_NOTES[result.end]),
      });
    } else if (result.pause) {
      this.save(row, { status: 'paused', snapshot: snapshot(result.pause) });
    } else if (result.news.length === 0) {
      this.save(row, { state: next, snapshot: snapshot() });
    } else {
      const delivery = await this.deliver(row, read, result, readAt);
      if (delivery === 'archived') {
        this.save(row, { status: 'ended', snapshot: snapshot(END_NOTES.archived) });
      } else {
        // News stays untold until a send lands, so the next read reports it again.
        this.save(
          row,
          delivery === 'delivered'
            ? { state: next, snapshot: snapshot() }
            : { snapshot: snapshot() },
        );
      }
    }
  }

  /** One wake per piece of news: the message id is derived from it, so a retry never duplicates. */
  private async deliver(
    row: PrWatchRow,
    read: PrRead,
    result: Evaluation,
    readAt: number,
  ): Promise<Delivery> {
    const chat = await getChatById(this.deps.db(), row.chatId);
    if (!chat || chat.archivedAt) return 'archived';
    const { text, summary } = buildWakeMessage(read, result.news, result.ignored);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([read.headSha, result.news]))
      .digest('hex')
      .slice(0, 16);
    try {
      await this.deps.sendMessage(
        {
          chatId: row.chatId,
          subChatId: row.subChatId,
          projectId: chat.projectId ?? '',
          userMessage: {
            id: `pr-watch-${row.id}-${fingerprint}`,
            role: 'user',
            parts: [{ type: 'text', text }],
            metadata: { triggerSummary: summary },
          },
        },
        {
          rejectIfBusy: true,
          // Inside admission: a held background wait or a live Flow run owns the chat.
          beforeSend: async () => {
            const stale = (this.lastCompletion.get(row.subChatId) ?? 0) > readAt;
            const flowRun = await getActiveFlowRunForSubChat(this.deps.db(), row.subChatId);
            if (stale || flowRun || (await this.deps.isBusy(row.subChatId))) {
              throw new ChatBusyError();
            }
          },
        },
      );
      return 'delivered';
    } catch (error) {
      if (error instanceof DuplicateMessageError) return 'delivered';
      if (!(error instanceof ChatBusyError)) log.warn('[pr-watch] wake not sent:', error);
      return 'held';
    }
  }

  /** Writes only while the watch still runs, so a Stop that lands mid-sweep is never overwritten. */
  private save(row: PrWatchRow, patch: Partial<Pick<PrWatchRow, 'status' | 'state' | 'snapshot'>>) {
    const visible = patch.status !== undefined || (patch.snapshot ?? row.snapshot) !== row.snapshot;
    if (updatePrWatch(this.deps.db(), row.id, ['watching'], patch) && visible)
      this.deps.broadcast();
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
