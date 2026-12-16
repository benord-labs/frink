import type { BrowserLoadError } from '../../types/browser';
import { isLoopbackHost } from './origin';

// Chromium net error codes (net/base/net_error_list.h) grouped by what a person can do about them.
const NOT_ANSWERING = new Set([-102, -109]);
const NOT_FOUND = new Set([-105, -137]);
const OFFLINE = new Set([-106]);
const TOO_SLOW = new Set([-7, -118]);
const DROPPED = new Set([-21, -100, -101, -324]);
const REDIRECT_LOOP = -310;

function isLocal(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Why a page did not load, with what to try, in words for people. */
export function loadErrorReason({ code, url }: BrowserLoadError): string {
  if (NOT_ANSWERING.has(code)) {
    return isLocal(url)
      ? "Nothing is answering at this address. If it's your dev server, check that it's running."
      : "The site isn't answering. Check the address, then try again.";
  }
  if (NOT_FOUND.has(code)) return "This address couldn't be found. Check it for typos.";
  if (OFFLINE.has(code)) return "You're offline. Check your internet connection, then try again.";
  if (TOO_SLOW.has(code)) return 'The site took too long to answer. Try again in a moment.';
  if (DROPPED.has(code)) return 'The connection dropped before the page arrived. Try again.';
  if (code === REDIRECT_LOOP) {
    return "This page keeps redirecting. Clearing this site's data from the menu may fix it.";
  }
  if (code <= -200 && code > -300) {
    return "This site's security certificate can't be trusted, so the page wasn't opened.";
  }
  return 'Something went wrong while loading it. Try again.';
}
