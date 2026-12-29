/** Frames one end may have on the way. The relay hangs up past eight for a phone, both ways together. */
const MAX_FRAMES = 3;
/** Room for one full part, so a slow link can still acknowledge everything on its way in time. */
const MAX_BYTES = 192 * 1024;

/** Runs sends in call order, a few at once while they are small. Waiting out a round trip for each
 * small file would make an app's first page take many seconds on mobile data. */
export function createSendWindow() {
  const waiting: { bytes: number; go: () => void }[] = [];
  let frames = 0;
  let bytes = 0;
  const fits = (more: number) => frames === 0 || (frames < MAX_FRAMES && bytes + more <= MAX_BYTES);
  const next = () => {
    while (waiting.length > 0 && fits(waiting[0].bytes)) {
      const first = waiting.shift()!;
      frames += 1;
      bytes += first.bytes;
      first.go();
    }
  };
  return async <T>(size: number, send: () => Promise<T>): Promise<T> => {
    await new Promise<void>((go) => {
      waiting.push({ bytes: size, go });
      next();
    });
    try {
      return await send();
    } finally {
      frames -= 1;
      bytes -= size;
      next();
    }
  };
}
