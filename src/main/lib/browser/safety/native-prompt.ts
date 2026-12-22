import { type Dialog, dialog, type MessageBoxOptions } from 'electron';
import { windowManager } from '../../../windows/window-manager';

/** A yes/no question in a native dialog; true when the person picked the first button. */
export type AskUser = (options: MessageBoxOptions) => Promise<boolean>;

/** Answers kept for this app run, keyed by whatever the caller remembers per (origin, kind). */
export type RememberedAnswers = Map<string, boolean | Promise<boolean>>;

export async function askUserNatively(
  options: MessageBoxOptions,
  box: Pick<Dialog, 'showMessageBox'> = dialog,
): Promise<boolean> {
  // On Windows a box owned by another window can block all mouse input until it closes.
  const parent =
    process.platform === 'win32' ? null : windowManager.getAll().find((win) => win.isFocused());
  const { response } = parent
    ? await box.showMessageBox(parent, options)
    : await box.showMessageBox(options);
  return response === 0;
}

/**
 * Ask once per key: concurrent requests share the open dialog, and the answer is reused for the
 * rest of the run. With `forgetDeny`, a "no" is not kept, so the next attempt asks again.
 */
export function askOnce(
  answers: RememberedAnswers,
  key: string,
  ask: () => Promise<boolean>,
  forgetDeny = false,
): Promise<boolean> {
  const known = answers.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const pending = ask().then(
    (answer) => {
      if (answer || !forgetDeny) answers.set(key, answer);
      else answers.delete(key);
      return answer;
    },
    () => {
      answers.delete(key);
      return false;
    },
  );
  answers.set(key, pending);
  return pending;
}

/** Keeps dialog text to one short line, whatever the page or server put in it. */
export function promptLine(value: string, max = 120): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}
