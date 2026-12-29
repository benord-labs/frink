import { describe, expect, it, vi } from 'vitest';
import type { KeyValue } from '../computer-store';
import { lastReachedLog, SAVE_EVERY_MS } from './last-reached';

function memoryStore() {
  const values = new Map<string, string>();
  const set = vi.fn(async (key: string, value: string) => void values.set(key, value));
  const store: KeyValue = {
    get: async (key) => values.get(key) ?? null,
    set,
    remove: async (key) => void values.delete(key),
  };
  return { store, set, values };
}

const NOW = Date.UTC(2026, 8, 29);

describe('when a computer was last reached', () => {
  it('survives a relaunch, per computer', async () => {
    const { store } = memoryStore();
    lastReachedLog(store).note('computer-1', NOW);
    const relaunched = lastReachedLog(store);
    await relaunched.load(['computer-1', 'computer-2']);
    expect(relaunched.at('computer-1')).toBe(NOW);
    expect(relaunched.at('computer-2')).toBeUndefined();
  });

  it('knows every answer but writes at most once a minute', () => {
    const { store, set } = memoryStore();
    const log = lastReachedLog(store);
    for (const after of [0, 3000, SAVE_EVERY_MS - 1]) log.note('computer-1', NOW + after);
    expect(log.at('computer-1')).toBe(NOW + SAVE_EVERY_MS - 1);
    expect(set).toHaveBeenCalledTimes(1);
    log.note('computer-1', NOW + SAVE_EVERY_MS);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('forgets a computer everywhere', async () => {
    const { store, values } = memoryStore();
    const log = lastReachedLog(store);
    log.note('computer-1', NOW);
    log.forget('computer-1');
    expect(log.at('computer-1')).toBeUndefined();
    await vi.waitFor(() => expect(values.size).toBe(0));
  });

  it('shows nothing when the saved time cannot be read', async () => {
    const { store, values } = memoryStore();
    values.set('frink.mobile.last-reached.v1.computer-1', 'broken');
    const log = lastReachedLog(store);
    await log.load(['computer-1']);
    expect(log.at('computer-1')).toBeUndefined();
    const locked = lastReachedLog({ ...store, get: () => Promise.reject(new Error('locked')) });
    await expect(locked.load(['computer-1'])).resolves.toBeUndefined();
  });
});
