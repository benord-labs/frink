import type { Written } from '../../../../../shared/lib/browser/written';
import type { BrowserActInput } from '../../../mcp/browser-tools/schemas';
import type { BrowserCdp, PageBinding } from '../cdp-session';
import type { Dispatch } from '../input';
import { type MaySend, writtenBefore } from '.';
import { liftGuard } from './script-guard';

export class HeldMessage extends Error {
  constructor(readonly held: Written) {
    super('It would send a message.');
  }
}

type Step = { cdp: BrowserCdp; dispatch: Dispatch; maySend: MaySend; binding?: PageBinding };

/** Input for a step that sends nothing the owner has not said yes to; throws HeldMessage otherwise.
 * Read again as the first input goes out, which uses the yes: the text may have changed meanwhile. */
export async function shownDispatch(
  { cdp, dispatch, maySend, binding }: Step,
  input: BrowserActInput,
): Promise<Dispatch> {
  // An open dialog stops the page, which then answers nothing.
  if (input.action === 'dialog') return dispatch;
  const read = async (): Promise<Written | null> => {
    const written = await writtenBefore(cdp, input, binding?.mayReadFrame);
    return written?.isUnsure && 'sends' in input && input.sends === false ? null : written;
  };
  const written = await read();
  if (written && !maySend(written, true)) throw new HeldMessage(written);
  await liftGuard(cdp);
  let isChecked = !written;
  return async (method, params) => {
    if (!isChecked) {
      isChecked = true;
      const now = await read();
      if (now && !maySend(now)) throw new HeldMessage(now);
    }
    await dispatch(method, params);
  };
}
