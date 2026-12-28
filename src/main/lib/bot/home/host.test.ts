import type { NativeImage } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserController, BrowserPageState } from '../../../../shared/types/browser';
import { getBrowserRegistry } from '../../browser';
import { stub } from '../../browser/test-stub';
import type { BrowserPage, BrowserSession } from '../../browser/types';
import { homeHost } from './host';

const CHAT = { chatId: 'chat', subChatId: 'tab' };

afterEach(() => vi.restoreAllMocks());

function showPage(state: Partial<BrowserPageState>, image: Partial<NativeImage>) {
  const page = stub<BrowserPage>({
    tier: 'hidden',
    state: () => stub<BrowserPageState>(state),
    screenshot: async () => stub<NativeImage>(image),
  });
  const session = stub<BrowserSession>({ pageFor: () => page });
  vi.spyOn(getBrowserRegistry(), 'getSession').mockReturnValue(session);
}

describe('a look at the page the bot is on', () => {
  it('is a small picture', async () => {
    const small = stub<NativeImage>({ toJPEG: () => Buffer.from('small') });
    const resize = vi.fn(() => small);
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => false, resize });
    expect(await homeHost.look(CHAT)).toBe('data:image/jpeg;base64,c21hbGw=');
    expect(resize).toHaveBeenCalledWith({ width: 480 });
  });

  it('is nothing without a page, or while the page shows nothing', async () => {
    vi.spyOn(getBrowserRegistry(), 'getSession').mockReturnValue(null);
    expect(await homeHost.look(CHAT)).toBeNull();
    expect(homeHost.isBrowsing(CHAT)).toBe(false);
    showPage({ url: '' }, {});
    expect(await homeHost.look(CHAT)).toBeNull();
    showPage({ url: 'https://shop.example/' }, { isEmpty: () => true });
    expect(await homeHost.look(CHAT)).toBeNull();
  });

  it.each<[BrowserController, boolean]>([
    [{ kind: 'agent', subChatId: 'tab' }, true],
    [{ kind: 'human' }, false],
    [{ kind: 'none' }, false],
  ])('is on for the reply while %j has the page: %s', (controller, isOn) => {
    showPage({ url: 'https://shop.example/', controller }, {});
    expect(homeHost.isBrowsing(CHAT)).toBe(isOn);
  });
});
