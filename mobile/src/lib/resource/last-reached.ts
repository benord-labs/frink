import type { KeyValue } from '../computer-store';

/** Answers arrive every few seconds, so the saved time may trail the real one by this much. */
export const SAVE_EVERY_MS = 60_000;

const keyFor = (deviceId: string) => `frink.mobile.last-reached.v1.${deviceId}`;

/** When each computer last answered, kept across launches. A failed save only loses that time. */
export function lastReachedLog(store: KeyValue) {
  const times = new Map<string, number>();
  const saved = new Map<string, number>();
  return {
    async load(deviceIds: string[]) {
      await Promise.all(
        deviceIds.map(async (deviceId) => {
          const time = Number(await store.get(keyFor(deviceId)).catch(() => null));
          if (time > 0 && !times.has(deviceId)) times.set(deviceId, time);
        }),
      );
    },
    at: (deviceId: string) => times.get(deviceId),
    note(deviceId: string, now = Date.now()) {
      times.set(deviceId, now);
      if (Math.abs(now - (saved.get(deviceId) ?? 0)) < SAVE_EVERY_MS) return;
      saved.set(deviceId, now);
      void store.set(keyFor(deviceId), String(now)).catch(() => undefined);
    },
    forget(deviceId: string) {
      times.delete(deviceId);
      saved.delete(deviceId);
      void store.remove(keyFor(deviceId)).catch(() => undefined);
    },
  };
}
