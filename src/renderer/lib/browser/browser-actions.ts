import { toast } from 'sonner';
import type { BrowserTabKey, BrowserZoomStep, EmulationPatch } from '../../../shared/types/browser';
import { trpcClient } from '../trpc';
import { requestAddressFocus } from './browser-shortcuts';
import { sendCaptureToComposer, sendErrorsToComposer } from './composer-handoff';

type BrowserControlOp = 'take' | 'handBack' | 'stop';
export type PickResult = 'started' | 'done' | 'failed';

/** Everything the panel's buttons do. Each call reports its own failure to the user. */
export type BrowserActions = {
  navigate: (url: string, pageId?: string) => void;
  back: (pageId: string) => void;
  forward: (pageId: string) => void;
  reload: (pageId: string) => void;
  stop: (pageId: string) => void;
  /** Without an address, a blank page whose address field takes the keyboard. */
  openPage: (url?: string) => void;
  closePage: (pageId: string) => void;
  selectPage: (pageId: string) => void;
  /** Opens the page closed last in this chat. */
  reopenPage: () => void;
  /** Resolves once the page then shown can take the keyboard. */
  tabKey: (key: BrowserTabKey) => Promise<void>;
  focusPage: () => void;
  control: (pageId: string, op: BrowserControlOp) => void;
  emulate: (patch: EmulationPatch) => void;
  sendErrors: (pageId: string, url: string) => void;
  capture: (pageId: string, fullPage: boolean) => void;
  pick: (op: PickOp) => Promise<PickResult>;
  clearSiteData: (pageId: string) => void;
  openDevTools: (pageId: string) => void;
  openExternal: (pageId: string) => void;
  copyUrl: (url: string) => void;
  zoom: (pageId: string, step: BrowserZoomStep) => void;
  /** Opens, or forgets, the link the page wanted another app to open. */
  answerExternalLink: (pageId: string, open: boolean) => void;
  showDownload: (downloadId: string) => void;
};

type BrowserClient = typeof trpcClient.browser;

const FAILED = 'The browser could not do that. Try again.';

async function run<T>(call: () => Promise<T>): Promise<void> {
  try {
    await call();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : FAILED);
  }
}

type PickOp = 'start' | 'edit' | 'done';

async function runPick(client: BrowserClient, chatId: string, op: PickOp): Promise<PickResult> {
  try {
    await client.pick.mutate({ chatId, op });
  } catch (error) {
    toast.error(error instanceof Error ? error.message : FAILED);
    return 'failed';
  }
  return op === 'done' ? 'done' : 'started';
}

// No success toast: the composer chip confirms it, and a toast over the panel freezes the page.
async function sendErrors(client: BrowserClient, chatId: string, pageId: string, url: string) {
  sendErrorsToComposer(chatId, url, await client.errors.mutate({ chatId, pageId }));
}

async function capture(client: BrowserClient, chatId: string, pageId: string, fullPage: boolean) {
  const still = await client.capture.mutate({ chatId, pageId, fullPage });
  sendCaptureToComposer(chatId, still.dataUrl, still.filename);
}

export function createBrowserActions(
  chatId: string,
  client: BrowserClient = trpcClient.browser,
): BrowserActions {
  return {
    navigate: (input, pageId) => run(() => client.navigate.mutate({ chatId, pageId, input })),
    back: (pageId) => run(() => client.back.mutate({ chatId, pageId })),
    forward: (pageId) => run(() => client.forward.mutate({ chatId, pageId })),
    reload: (pageId) => run(() => client.reload.mutate({ chatId, pageId })),
    stop: (pageId) => run(() => client.stop.mutate({ chatId, pageId })),
    openPage: (url) => {
      if (!url) requestAddressFocus(chatId);
      run(() => client.openPage.mutate({ chatId, url }));
    },
    closePage: (pageId) => run(() => client.closePage.mutate({ chatId, pageId })),
    selectPage: (pageId) => run(() => client.selectPage.mutate({ chatId, pageId })),
    reopenPage: () => run(() => client.reopenPage.mutate({ chatId })),
    tabKey: (key) => run(() => client.tabKey.mutate({ chatId, key })),
    focusPage: () => run(() => client.focusPage.mutate({ chatId })),
    control: (pageId, op) => run(() => client.control.mutate({ chatId, pageId, op })),
    emulate: (patch) => run(() => client.emulate.mutate({ chatId, patch })),
    sendErrors: (pageId, url) => run(() => sendErrors(client, chatId, pageId, url)),
    capture: (pageId, fullPage) => run(() => capture(client, chatId, pageId, fullPage)),
    pick: (op) => runPick(client, chatId, op),
    clearSiteData: (pageId) =>
      run(async () => {
        await client.clearSiteData.mutate({ chatId, pageId });
        toast.success('Site data cleared');
      }),
    openDevTools: (pageId) => run(() => client.openDevTools.mutate({ chatId, pageId })),
    openExternal: (pageId) => run(() => client.openExternal.mutate({ chatId, pageId })),
    copyUrl: (url) =>
      run(async () => {
        await navigator.clipboard.writeText(url);
        toast.success('Address copied');
      }),
    zoom: (pageId, step) => run(() => client.zoom.mutate({ chatId, pageId, step })),
    answerExternalLink: (pageId, open) =>
      run(() => client.externalLink.mutate({ chatId, pageId, op: open ? 'open' : 'dismiss' })),
    showDownload: (downloadId) => run(() => client.showDownload.mutate({ chatId, downloadId })),
  };
}
