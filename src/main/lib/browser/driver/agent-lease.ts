import type { AgentLease } from '../types';

/** The part of a webContents the lease touches. */
export type LeaseTarget = {
  setBackgroundThrottling(allowed: boolean): void;
  isDestroyed(): boolean;
};

export const LEASE_GRACE_MS = 15_000;

type Timers = {
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
};

/**
 * Background throttling off while any execution drives a page: a hidden or covered page otherwise
 * stalls CDP input for seconds. Restored 15 s after the last holding execution releases it.
 */
export class AgentLeaseTable implements AgentLease {
  private readonly holders = new Map<LeaseTarget, Set<string>>();
  private readonly restoring = new Map<LeaseTarget, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly graceMs = LEASE_GRACE_MS,
    private readonly timers: Timers = globalThis,
  ) {}

  acquire(wc: LeaseTarget, executionId: string): void {
    if (wc.isDestroyed()) return;
    const pending = this.restoring.get(wc);
    if (pending) this.timers.clearTimeout(pending);
    this.restoring.delete(wc);
    const holders = this.holders.get(wc) ?? new Set<string>();
    // Still unthrottled during the grace period.
    if (!pending && holders.size === 0) wc.setBackgroundThrottling(false);
    holders.add(executionId);
    this.holders.set(wc, holders);
  }

  release(executionId: string): void {
    for (const [wc, holders] of this.holders) {
      if (!holders.delete(executionId) || holders.size > 0) continue;
      this.holders.delete(wc);
      this.restoring.set(
        wc,
        this.timers.setTimeout(() => this.restore(wc), this.graceMs),
      );
    }
  }

  /** True while held and, unless `onlyAtWork`, during the grace period after the last release. */
  isHeld(wc: LeaseTarget, onlyAtWork = false): boolean {
    return this.holders.has(wc) || (!onlyAtWork && this.restoring.has(wc));
  }

  private restore(wc: LeaseTarget): void {
    this.restoring.delete(wc);
    if (!wc.isDestroyed()) wc.setBackgroundThrottling(true);
  }
}

/** The app-wide lease; tool calls acquire it per execution, the turn's end releases it. */
export const agentLease = new AgentLeaseTable();
