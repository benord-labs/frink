import type { BrowserTabKey } from '../../../../shared/types/browser';
import { noteUserInput } from '../control';
import type { BrowserPage, BrowserSession } from '../types';

export const AGENT_HAS_PAGE_MESSAGE =
  'The agent is using this page. Wait for it to finish, then close the page.';

/** Does what one of the person's keys asks with the chat's tabs; returns the page then shown. Chosen
 * here, where the tabs are always current, so quick presses each act on the next one. */
export async function pressTabKey(
  session: BrowserSession,
  key: BrowserTabKey,
): Promise<BrowserPage | null> {
  if (key === 'reopen') return session.reopenPage();
  const { pages } = session;
  const at = pages.findIndex((page) => page.id === session.activePageId);
  if (at < 0) return null;
  if (key === 'back' || key === 'forward') {
    noteUserInput(pages[at]);
    if (key === 'back') pages[at].goBack();
    else pages[at].goForward();
  } else if (key === 'close') {
    // Taken over, the page is the person's again, and theirs to close.
    if (pages[at].state().controller.kind === 'agent') throw new Error(AGENT_HAS_PAGE_MESSAGE);
    session.closePage(pages[at].id);
  } else {
    const step = key === 'next' ? 1 : pages.length - 1;
    session.selectPage(pages[(at + step) % pages.length].id);
  }
  return session.pages.find((page) => page.id === session.activePageId) ?? null;
}
