const MINUTE = 60_000;
/** The relay hangs up past 2048 frames a minute from one end, or 64 MiB a minute over the link. A
 * full allowance and a minute's refill stay under both, with room left for chats. */
const FRAMES = { full: 600, perMinute: 1000 };
const BYTES = { full: 24 * 1024 * 1024, perMinute: 24 * 1024 * 1024 };

/** What a body of `bytes` weighs on the relay: base64 in an encrypted JSON frame. */
const wireBytes = (bytes: number) => Math.ceil(bytes / 3) * 4 + 512;

export type Pace = {
  /** Notes a frame that already crossed the relay. */
  spent(bytes: number): void;
  /** Waits until a frame with this much body may be sent, and notes it. */
  take(bytes: number): Promise<void>;
};

/** Keeps app traffic, both ways together, inside what the relay allows. */
export function createPace(now = () => Date.now()): Pace {
  let frames = FRAMES.full;
  let bytes = BYTES.full;
  let at = now();
  let queue = Promise.resolve();
  const refill = () => {
    const minutes = Math.max(0, now() - at) / MINUTE;
    at = now();
    frames = Math.min(FRAMES.full, frames + minutes * FRAMES.perMinute);
    bytes = Math.min(BYTES.full, bytes + minutes * BYTES.perMinute);
  };
  const spent = (body: number) => {
    refill();
    frames -= 1;
    bytes -= wireBytes(body);
  };
  const wait = async (body: number) => {
    refill();
    const missing = Math.max(
      (1 - frames) / FRAMES.perMinute,
      (wireBytes(body) - bytes) / BYTES.perMinute,
    );
    if (missing > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(missing * MINUTE)));
      return wait(body);
    }
    spent(body);
  };
  return {
    spent,
    take: (body) => (queue = queue.then(() => wait(body))),
  };
}
