import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { consumePromisedClipboardItems } from './happy-dom-clipboard';

describe('consumePromisedClipboardItems', () => {
  it('lets a promised clipboard item be cancelled without an unhandled rejection', async () => {
    // A fresh window's ClipboardItem: the shared test setup already wrapped the global one.
    const scope = { ClipboardItem: new Window().ClipboardItem };
    consumePromisedClipboardItems(scope);
    let cancel = (_reason: Error) => {};
    const pending = new Promise<string>((_, reject) => {
      cancel = reject;
    });
    const item = new scope.ClipboardItem({ 'text/plain': pending });

    cancel(new Error('Canceled'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(item.types).toEqual(['text/plain']);
  });

  it('leaves an environment without ClipboardItem untouched', () => {
    const scope = {};
    consumePromisedClipboardItems(scope);
    expect(scope).toEqual({});
  });
});
