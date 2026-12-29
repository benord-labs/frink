import type { Page } from '@playwright/test';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import {
  type AppRequestHead,
  appRequestHeadSchema,
  packHead,
  unpackHead,
} from '@frink/shared/lib/mobile-app-link';
import { corsHeaders, fixtureHost, openApp } from './app';
import { overviewFixture } from './data';

export const STOCKROOM: MobileApp = {
  id: 'stockroom',
  name: 'Stockroom',
  page: '/',
  state: 'running',
  hasIcon: false,
  origin: 'http://127.0.0.1:24000',
};

type Computer = {
  /** Undefined for a computer too old to know about apps. */
  apps: MobileApp[] | undefined;
  error: { status: number; message: string } | null;
};

/** An app that answers every request with one page, until `error` says the computer refused. */
export async function openWithApps(page: Page, apps: Computer['apps']) {
  const computer: Computer = { apps, error: null };
  const asked: AppRequestHead[] = [];
  const state = await openApp(page, {
    respond: (input) =>
      input.type === 'overview' ? { ...overviewFixture(), apps: computer.apps } : undefined,
  });
  await page.route(`${fixtureHost}/api/app`, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });
    if (state.offline) return route.abort('connectionreset');
    const { head } = unpackHead(new Uint8Array(request.postDataBuffer()!));
    asked.push(appRequestHeadSchema.parse(head));
    if (computer.error)
      return route.fulfill({
        status: computer.error.status,
        headers: corsHeaders,
        json: { error: computer.error.message },
      });
    const html = new TextEncoder().encode('<h1>Phones in stock</h1>');
    const body = Buffer.from(packHead({ status: 200, headers: [] }, html));
    return route.fulfill({ headers: corsHeaders, body });
  });
  return { state, computer, asked };
}
