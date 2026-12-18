import { afterEach, describe, expect, it } from 'vitest';
import { browserComposerInboxAtomFamily } from '../chat-artifacts/composer-inbox';
import { appStore } from '../jotai-store';
import { sendErrorsToComposer } from './composer-handoff';

const inbox = (chatId: string) => appStore.get(browserComposerInboxAtomFamily(chatId));

afterEach(() => {
  appStore.set(browserComposerInboxAtomFamily('chat'), []);
});

describe('sendErrorsToComposer', () => {
  it('sends one context block listing console errors and failed requests', () => {
    const sent = sendErrorsToComposer('chat', 'http://localhost:3000/cart', {
      console: [{ level: 'error', text: 'TypeError: x is undefined', source: 'app.js:12' }],
      network: [
        { method: 'GET', url: '/api/cart', status: 500 },
        { method: 'POST', url: '/api/pay', error: 'net::ERR_FAILED' },
      ],
    });
    expect(sent).toBe(true);
    expect(inbox('chat')).toEqual([
      {
        kind: 'context',
        source: 'browser:http://localhost:3000/cart',
        text: [
          'Browser errors (3) on localhost:3000/cart',
          'console error: TypeError: x is undefined (app.js:12)',
          'request: GET /api/cart → 500',
          'request: POST /api/pay → net::ERR_FAILED',
        ].join('\n'),
      },
    ]);
  });

  it('sends nothing when the page has no errors left', () => {
    expect(sendErrorsToComposer('chat', 'https://example.com/', { console: [], network: [] })).toBe(
      false,
    );
    expect(inbox('chat')).toEqual([]);
  });
});
