import log from 'electron-log';
import { Listeners } from '../../../shared/utils/listeners';

/** Every reason to keep the computer awake. Each owning registry reports its own; a paired phone
 * that may want to reach this computer is not work, so it is read separately. */
export type WorkSource =
  | 'agent-turns'
  | 'background-waits'
  | 'flow-nodes'
  | 'limit-waits'
  | 'paired-phone';

const busySources = new Set<WorkSource>();
const listeners = new Listeners();

/** Called by a registry after it mutates; listeners hear only when a source flips busy ↔ idle. */
export function reportWork(source: WorkSource, active: boolean): void {
  if (busySources.has(source) === active) return;
  if (active) busySources.add(source);
  else busySources.delete(source);
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      log.warn('[WorkActivity] listener failed', { source, error });
    }
  }
}

export function isWorkActive(): boolean {
  return busySources.size > (isPhonePaired() ? 1 : 0);
}

/** Mobile access is running and a phone is paired with it. */
export function isPhonePaired(): boolean {
  return busySources.has('paired-phone');
}

export function onWorkChange(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/** Test-only: forget reported sources and listeners. */
export function _resetWorkActivityForTests(): void {
  busySources.clear();
  listeners.clear();
}
