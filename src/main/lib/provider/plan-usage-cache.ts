import type { RateLimitSnapshot } from '../../../shared/types/rate-limit';
import { captureMainException } from '../sentry/init';

/** One probe per window, successful or not — the Usage tab refetches every minute. */
const PLAN_USAGE_TTL_MS = 5 * 60_000;

/** Injection seam for tests; production keeps the default. */
export const planUsageClock = { now: (): number => Date.now() };

/** The latest read for one login. A new login gets a new entry, so an older login's probe
 * finishing late writes only to its own, discarded entry. */
type Entry<S> = {
  login: string | null;
  at: number;
  snapshot: S | null;
  pull: Promise<void>;
  inFlight: boolean;
  /** The last read threw, so `snapshot` is an older one. */
  failed: boolean;
};

type PlanUsageProbe<C, S> = (credential: C, login: string | null) => Promise<S>;

/** Re-read after `afterMs` instead of the TTL when the probe fails or `incomplete` says so. */
type RetrySoon<S> = { afterMs: number; incomplete: (snapshot: S) => boolean };

/** Plan usage read by `probe` at most once per TTL (sooner per `retrySoon`), callers sharing one
 * read. A stale read returns at once; a `login` change waits for its own read. */
export function createPlanUsageCache<C, S extends RateLimitSnapshot = RateLimitSnapshot>(
  probe: PlanUsageProbe<C, S>,
  sentrySurface: string,
  retrySoon?: RetrySoon<S>,
) {
  let current: Entry<S> | null = null;

  function scheduleRetrySoon(entry: Entry<S>): void {
    if (retrySoon) entry.at = planUsageClock.now() - PLAN_USAGE_TTL_MS + retrySoon.afterMs;
  }

  function startPull(entry: Entry<S>, credential: C): void {
    entry.inFlight = true;
    entry.pull = probe(credential, entry.login)
      .then((snapshot) => {
        entry.snapshot = snapshot;
        entry.failed = false;
        if (retrySoon?.incomplete(snapshot)) scheduleRetrySoon(entry);
      })
      .catch((err) => {
        entry.failed = true;
        captureMainException(err, { surface: sentrySurface });
        scheduleRetrySoon(entry);
      })
      .finally(() => {
        entry.inFlight = false;
      });
  }

  /** This login's entry, re-read when its last read started at least `maxAgeMs` ago. */
  function entryFor(credential: C, login: string | null, maxAgeMs: number): Entry<S> {
    const now = planUsageClock.now();
    if (current === null || current.login !== login) {
      current = {
        login,
        at: now,
        snapshot: null,
        failed: false,
        pull: Promise.resolve(),
        inFlight: false,
      };
      startPull(current, credential);
    } else if (!current.inFlight && now - current.at >= maxAgeMs) {
      current.at = now;
      startPull(current, credential);
    }
    return current;
  }

  return {
    async get(credential: C, login: string | null = null): Promise<S | null> {
      const entry = entryFor(credential, login, PLAN_USAGE_TTL_MS);
      if (!entry.snapshot) await entry.pull;
      return entry.snapshot;
    },
    /** A read started within `maxAgeMs`, shared by every caller asking at the same time; null when
     * it failed, never an older one. */
    async fresh(credential: C, login: string | null, maxAgeMs: number): Promise<S | null> {
      let entry = entryFor(credential, login, maxAgeMs);
      // A slow read still running may have started too long ago: let it finish, then read again.
      if (planUsageClock.now() - entry.at >= maxAgeMs) {
        await entry.pull;
        entry = entryFor(credential, login, maxAgeMs);
      }
      await entry.pull;
      return entry.failed ? null : entry.snapshot;
    },
    /** Forget the cached read, so the next `get` probes again (an account change, or between tests). */
    reset(): void {
      current = null;
    },
  };
}
