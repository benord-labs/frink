import { access } from 'node:fs/promises';
import type { Event, MouseInputEvent, WebContents } from 'electron';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { getProjectById } from '../../db/repos/projects';
import { handBack, hideDuringCaptures, takeOver, withOverlayHidden } from '../control';
import { BrowserCdp } from '../driver';
import { captureFrame, PROOF_SETTLE_MS } from '../proof';
import type { BrowserPage } from '../types';
import type { PickTarget } from './pick';

/** The folder source files are mapped into: the chat's worktree, else its project; null for a
 * general chat, whose home folder is too wide to vouch for. */
export async function chatSourceFolder(
  chatId: string,
  db: ReturnType<typeof getDatabase> = getDatabase(),
): Promise<string | null> {
  const chat = await getChatById(db, chatId);
  if (!chat?.projectId) return null;
  if (chat.worktreePath && (await exists(chat.worktreePath))) return chat.worktreePath;
  const project = await getProjectById(db, chat.projectId);
  if (!project || project.path.startsWith('virtual://')) return null;
  return (await exists(project.path)) ? project.path : null;
}

function exists(folder: string): Promise<boolean> {
  return access(folder).then(
    () => true,
    () => false,
  );
}

/** The user has the page while picking; afterwards it goes back to whoever had it before. */
function takeControl(page: BrowserPage): () => void {
  const before = page.state().controller.kind;
  takeOver(page);
  return () => {
    if (page.state().controller.kind !== 'human') return;
    if (before === 'agent') handBack(page);
    else if (before === 'none') page.update({ controller: { kind: 'none' } });
  };
}

function watchGone(page: BrowserPage, gone: () => void): () => void {
  const wc = page.webContents;
  const onNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) gone();
  };
  wc.on('did-start-navigation', onNavigation);
  wc.on('render-process-gone', gone);
  wc.on('destroyed', gone);
  return () => {
    wc.off('did-start-navigation', onNavigation);
    wc.off('render-process-gone', gone);
    wc.off('destroyed', gone);
  };
}

function watchPointer(wc: WebContents, moved: (point: { x: number; y: number }) => void) {
  const onMouse = (_event: Event, mouse: MouseInputEvent) => {
    if (mouse.type !== 'mouseMove') return;
    const zoom = wc.getZoomFactor();
    moved({ x: mouse.x / zoom, y: mouse.y / zoom });
  };
  wc.on('before-mouse-event', onMouse);
  return () => wc.off('before-mouse-event', onMouse);
}

/** A live page as the picker sees it. Call after `page.wake()`. */
export function pickTargetFor(page: BrowserPage, projectPath: string | null): PickTarget {
  const wc = page.webContents;
  const cdp = BrowserCdp.for(wc);
  return {
    pageId: page.id,
    contentsId: wc.id,
    cdp,
    exclusive: (fn) => cdp.exclusive(fn),
    url: () => page.state().url,
    takeControl: () => takeControl(page),
    watchGone: (gone) => watchGone(page, gone),
    capture: () => withOverlayHidden(wc, () => page.screenshot({ format: 'png', overlay: 'hide' })),
    captureSettled: () => captureFrame(page, { mask: [], waitMs: PROOF_SETTLE_MS }),
    hideDuringCaptures: (hide) => hideDuringCaptures(wc, hide),
    projectPath,
    focus: () => wc.focus(),
    watchPointer: (moved) => watchPointer(wc, moved),
  };
}
