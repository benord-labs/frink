/** Something has to be in front of the person this long before an input means they saw it. */
const SETTLE_MS = 2_000;
const REPORT_EVERY_MS = 3_000;
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;

/** Calls `onSeen` when the person does something with this in front of them a while. Being open is not
 * enough: people walk away from an open window. Returns what stops it. */
export function watchSeen(onSeen: () => void): () => void {
  let settledAt = Date.now() + SETTLE_MS;
  let nextAt = 0;
  const settle = () => {
    settledAt = Date.now() + SETTLE_MS;
  };
  const report = ({ type }: Event) => {
    const now = Date.now();
    if (!document.hasFocus()) return settle();
    // A press can leave the chat, so it never waits for the next turn.
    if (now < settledAt || (now < nextAt && type !== 'pointerdown')) return;
    nextAt = now + REPORT_EVERY_MS;
    onSeen();
  };
  const options = { capture: true, passive: true };
  window.addEventListener('focus', settle);
  for (const name of INPUTS) window.addEventListener(name, report, options);
  return () => {
    window.removeEventListener('focus', settle);
    for (const name of INPUTS) window.removeEventListener(name, report, options);
  };
}
