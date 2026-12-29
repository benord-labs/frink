import type { Page } from '@playwright/test';
import { SHARE_EVENT, SHARE_KEY } from '../../src/lib/share/slot.web';

export const LAMP_LINK = 'https://market.example/item/42';
export const link = (value = LAMP_LINK) => ({ shareType: 'url', value });
export const words = (value: string) => ({ shareType: 'text', value });
/** A tiny green PNG. */
export const photo = {
  shareType: 'image',
  value:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
};
type Payload = { shareType: string; value: string };

/** Shares into the running app, as the extension does: it saves the share, then opens the app. */
export function shareInto(page: Page, ...payloads: Payload[]) {
  return page.evaluate(
    ([key, event, share]) => {
      sessionStorage.setItem(key, share);
      window.dispatchEvent(new Event(event));
    },
    [SHARE_KEY, SHARE_EVENT, JSON.stringify(payloads)] as const,
  );
}

/** A share that opens the closed app. Call it before the app opens. */
export function shareBeforeLaunch(page: Page, ...payloads: Payload[]) {
  return page.addInitScript(
    ([key, share]) => {
      if (sessionStorage.getItem('shared-once')) return;
      sessionStorage.setItem('shared-once', 'yes');
      sessionStorage.setItem(key, share);
    },
    [SHARE_KEY, JSON.stringify(payloads)] as const,
  );
}
