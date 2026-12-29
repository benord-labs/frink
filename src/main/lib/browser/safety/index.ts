import { BROWSER_WEB_PREFERENCES, installGuestPolicy } from './guest-policy';
import { installBrowserSessionPolicy } from './session-policy';

export {
  type BrowserGrantDecision,
  type BrowserToolClass,
  forgetTurnGrants,
  gateBrowserGrant,
  isAutoReviewing,
  mayReadOrigin,
  noteAutoReviewGaveUp,
  refuseInPlanMode,
} from './grant-gate';
export { installBrowserCertificatePolicy } from './guest-policy';
export { type BrowserDownload } from './session-policy';
export { isUnseen, markUnseen } from './unseen';
export {
  cleanApprovedText,
  cleanPageText,
  screenshotPreface,
  wrapPageText,
} from './untrusted-content';

/** What the browser host needs to build a page: its preferences and the two policies. */
export const BROWSER_SAFETY = {
  webPreferences: BROWSER_WEB_PREFERENCES,
  installSessionPolicy: installBrowserSessionPolicy,
  installGuestPolicy,
};
