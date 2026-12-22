import { z } from 'zod';
import type { CheckItem } from '../types';
import type { BaseChecks, PrRead, PrReview } from './read';

/** Fix rounds (checks or conflict wakes) Frink starts before an all-green run, then it pauses. */
export const FIX_ROUND_LIMIT = 3;
/** Review-only wakes in a row before review news goes quiet until the next push. */
const COMMENT_WAKE_LIMIT = 3;
/** Checks still running (or not yet reported) after this long stop holding news back. */
const HUNG_CHECK_MS = 45 * 60_000;
/** A watch with no push for this long ends: the PR is parked or abandoned. */
export const STALE_MS = 3 * 24 * 60 * 60_000;

/** What the agent was told, plus the loop counters; persisted as JSON on the watch row. */
export const WatchStateSchema = z.object({
  /** When this watch began or was last resumed: each resume is a new round of news. */
  startedAt: z.number(),
  headSha: z.string().nullable(),
  headSeenAt: z.number(),
  toldFailed: z.array(z.string()),
  toldConflict: z.boolean(),
  pendingSince: z.number().nullable(),
  reviewsThrough: z.string(),
  reviewIds: z.array(z.string()),
  commentWakes: z.number(),
  fixRounds: z.number(),
  /** Auto-watch's first read: news already settled before the watch counts as told. */
  baseline: z.boolean(),
});
export type WatchState = z.infer<typeof WatchStateSchema>;

export type WatchNews =
  | { kind: 'checks-failed'; failed: CheckItem[] }
  | { kind: 'conflicting' }
  | { kind: 'reviews'; reviews: PrReview[] }
  | { kind: 'merged'; prs: Array<{ number: number; url: string }> };

const WATCH_PHASES = [
  'pending',
  'failing',
  'conflict',
  'ready',
  'draft',
  'merged',
  'closed',
] as const;
type WatchPhase = (typeof WATCH_PHASES)[number];

/** What the sidebar shows for a watch; `note` says why it stopped or what blocks reading it. */
export const WatchSnapshotSchema = z.object({
  number: z.number(),
  title: z.string(),
  phase: z.enum(WATCH_PHASES),
  failing: z.array(z.string()),
  ignored: z.array(z.string()),
  note: z.string().optional(),
  /** When it merged, or when Frink saw it closed. */
  endedAt: z.number().optional(),
});
export type WatchSnapshot = z.infer<typeof WatchSnapshotSchema>;

export type Evaluation = {
  news: WatchNews[];
  /** State to save once the news is delivered, or straight away when there is none. */
  next: WatchState;
  /** What this read observed, without marking its news told: saved while delivery waits. */
  progress: WatchState;
  snapshot: WatchSnapshot;
  ignored: string[];
  end?: 'merged' | 'closed' | 'stale';
  pause?: string;
};

export function initialWatchState(now: number, baseline: boolean): WatchState {
  return {
    startedAt: now,
    headSha: null,
    headSeenAt: now,
    toldFailed: [],
    toldConflict: false,
    pendingSince: null,
    // GitHub stamps reviews to the second; the same format keeps string comparison chronological.
    reviewsThrough: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    reviewIds: [],
    commentWakes: 0,
    fixRounds: 0,
    baseline,
  };
}

type CheckView = { failing: CheckItem[]; ignored: string[]; pending: boolean };

function classifyChecks(checks: CheckItem[], base: BaseChecks): CheckView {
  const failed = checks.filter((check) => check.status === 'failure');
  // A check failing on the base tip is not this branch's doing; one still running there is unknown.
  const deferred = failed.some((check) => base.pending.includes(check.name));
  return {
    failing: failed.filter(
      (check) => !base.failing.includes(check.name) && !base.pending.includes(check.name),
    ),
    ignored: failed.filter((check) => base.failing.includes(check.name)).map((check) => check.name),
    pending: deferred || checks.some((check) => check.status === 'pending'),
  };
}

function phaseOf(read: PrRead, view: CheckView): WatchPhase {
  if (read.state === 'MERGED') return 'merged';
  if (read.state === 'CLOSED') return 'closed';
  if (read.isDraft) return 'draft';
  if (read.mergeable === 'CONFLICTING') return 'conflict';
  if (view.failing.length > 0) return 'failing';
  if (view.pending || read.checks.length === 0 || read.mergeable === 'UNKNOWN') return 'pending';
  return 'ready';
}

type ReviewPick = { fresh: PrReview[]; through: string; ids: string[] };

function pickReviews(state: WatchState, reviews: PrReview[], viewer: string): ReviewPick {
  const after = reviews.filter(
    (review) =>
      review.at > state.reviewsThrough ||
      (review.at === state.reviewsThrough && !state.reviewIds.includes(review.id)),
  );
  const through = after.reduce((latest, review) => (review.at > latest ? review.at : latest), '');
  const fresh = after.filter(
    (review) =>
      review.author !== viewer &&
      review.trusted &&
      review.state !== 'APPROVED' &&
      review.state !== 'PENDING' &&
      review.body.trim() !== '',
  );
  if (!through) return { fresh, through: state.reviewsThrough, ids: state.reviewIds };
  const atBoundary = after.filter((review) => review.at === through).map((review) => review.id);
  const ids = through === state.reviewsThrough ? [...state.reviewIds, ...atBoundary] : atBoundary;
  return { fresh, through, ids };
}

/** On a moved head the told state resets: a failure or conflict a push did not fix is news again. */
function carriedState(state: WatchState, read: PrRead, now: number): WatchState {
  if (state.headSha === null || state.headSha === read.headSha) {
    return { ...state, headSha: read.headSha };
  }
  return {
    ...state,
    headSha: read.headSha,
    headSeenAt: now,
    toldFailed: [],
    toldConflict: false,
    pendingSince: null,
    commentWakes: 0,
  };
}

type Observed = {
  next: WatchState;
  progress: WatchState;
  settled: boolean;
  checksKnown: boolean;
};

/** Green enough to give the agent a fresh fix budget: every check passed or was skipped. */
function isGreen(read: PrRead, view: CheckView): boolean {
  const passed = read.checks.every((check) => check.status !== 'cancelled');
  return passed && !view.pending && view.failing.length === 0 && read.mergeable === 'MERGEABLE';
}

/** What one read shows, news or not: settled checks become what was told once they are reported. */
function observe(carried: WatchState, read: PrRead, view: CheckView, now: number): Observed {
  // An empty rollup is CI that has not registered yet, or a read that lost the checks: both wait.
  const checksKnown = read.checks.length > 0;
  const waiting = view.pending || !checksKnown;
  const pendingSince = waiting ? (carried.pendingSince ?? now) : null;
  const settled = pendingSince === null || now - pendingSince >= HUNG_CHECK_MS;
  const progress: WatchState = { ...carried, pendingSince, baseline: false };
  const next: WatchState = {
    ...progress,
    toldFailed:
      checksKnown && settled ? view.failing.map((check) => check.name) : carried.toldFailed,
    // Told once per head: a conflict that clears and comes back on the same commit is not news.
    toldConflict: carried.toldConflict || read.mergeable === 'CONFLICTING',
    fixRounds: checksKnown && isGreen(read, view) ? 0 : carried.fixRounds,
  };
  return { next, progress, settled, checksKnown };
}

function fixNewsOf(carried: WatchState, read: PrRead, view: CheckView, observed: Observed) {
  const news: WatchNews[] = [];
  const newlyFailed = view.failing.some((check) => !carried.toldFailed.includes(check.name));
  if (observed.checksKnown && observed.settled && newlyFailed) {
    news.push({ kind: 'checks-failed', failed: view.failing });
  }
  if (read.mergeable === 'CONFLICTING' && !carried.toldConflict) news.push({ kind: 'conflicting' });
  return news;
}

/** Reviews wait for the checks to settle, so one wake carries both; a review-only streak goes quiet. */
function withReviews(
  carried: WatchState,
  observed: Observed,
  fixNews: WatchNews[],
  reviews: ReviewPick,
): Pick<Evaluation, 'news' | 'next' | 'progress'> {
  const fixing = fixNews.length > 0;
  const quiet = !fixing && carried.commentWakes >= COMMENT_WAKE_LIMIT;
  const ready = observed.settled && reviews.fresh.length > 0 && !quiet;
  const news: WatchNews[] = ready
    ? [...fixNews, { kind: 'reviews', reviews: reviews.fresh }]
    : fixNews;
  const hold = reviews.fresh.length > 0 && !observed.settled;
  const { next, progress } = observed;
  return {
    news,
    progress,
    next: {
      ...next,
      reviewsThrough: hold ? carried.reviewsThrough : reviews.through,
      reviewIds: hold ? carried.reviewIds : reviews.ids,
      fixRounds: fixing ? next.fixRounds + 1 : next.fixRounds,
      commentWakes: fixing ? 0 : next.commentWakes + (news.length > 0 ? 1 : 0),
    },
  };
}

function snapshotOf(read: PrRead, view: CheckView, now: number): WatchSnapshot {
  return {
    number: read.number,
    title: read.title,
    phase: phaseOf(read, view),
    failing: view.failing.map((check) => check.name),
    ignored: view.ignored,
    ...(read.state !== 'OPEN' && { endedAt: read.mergedAt ? Date.parse(read.mergedAt) : now }),
  };
}

const PAUSE_NOTE = `CI is still red after ${FIX_ROUND_LIMIT} fix rounds, so Frink stopped waking the agent.`;

/** Decides what is new on a PR since the agent was last told, from one fresh read. Pure. */
export function evaluateWatch(
  state: WatchState,
  read: PrRead,
  base: BaseChecks,
  viewer: string,
  now: number,
): Evaluation {
  const view = classifyChecks(read.checks, base);
  const outcome = { snapshot: snapshotOf(read, view, now), ignored: view.ignored, news: [] };
  if (read.state !== 'OPEN') {
    const end = read.state === 'MERGED' ? 'merged' : 'closed';
    return { ...outcome, next: state, progress: state, end };
  }
  const carried = carriedState(state, read, now);
  if (now - carried.headSeenAt > STALE_MS) {
    return { ...outcome, next: carried, progress: carried, end: 'stale' };
  }
  const observed = observe(carried, read, view, now);
  if (carried.baseline) {
    // Settled news predates the watch (the opening turn saw it); news still running does not.
    const next = observed.settled ? observed.next : { ...observed.next, toldFailed: [] };
    return { ...outcome, next, progress: next };
  }
  if (read.isDraft) return { ...outcome, next: observed.progress, progress: observed.progress };
  const fixNews = fixNewsOf(carried, read, view, observed);
  if (fixNews.length > 0 && carried.fixRounds >= FIX_ROUND_LIMIT) {
    return { ...outcome, next: carried, progress: carried, pause: PAUSE_NOTE };
  }
  const reviews = pickReviews(carried, read.reviews, viewer);
  return { ...outcome, ...withReviews(carried, observed, fixNews, reviews) };
}
