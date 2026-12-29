// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserPresentRequest } from '../../../../shared/types/browser';
import type { BrowserSurfaceBridge } from '@/lib/browser/use-browser-surface';
import { BrowserSurfaceSlot } from './index';

afterEach(cleanup);

describe('BrowserSurfaceSlot', () => {
  it('centres the chosen device width in full screen and restores the normal slot on exit', () => {
    const bridge: BrowserSurfaceBridge = { present: () => undefined, freeze: async () => null };
    const panel = (fullScreen: boolean) => (
      <BrowserSurfaceSlot
        chatId="phone"
        refreshKey="page"
        bridge={bridge}
        fullScreen={fullScreen}
        viewport={{ width: 390, height: 844, mobile: true }}
      />
    );
    const { container, rerender } = render(panel(false));
    const slot = container.querySelector('[data-browser-slot]');
    expect(slot).not.toHaveStyle({ maxWidth: '390px' });
    rerender(panel(true));
    expect(container.querySelector('[data-browser-slot]')).toBe(slot);
    expect(slot).toHaveStyle({ maxWidth: '390px', width: '100%', alignSelf: 'center' });
    rerender(panel(false));
    expect(slot).not.toHaveStyle({ maxWidth: '390px' });
  });

  it('claims the existing native page when a passive panel enters full screen', async () => {
    const presents: BrowserPresentRequest[] = [];
    const bridge: BrowserSurfaceBridge = {
      present: (request) => presents.push(request),
      freeze: async () => null,
    };
    const first = render(<BrowserSurfaceSlot chatId="shared" refreshKey="page" bridge={bridge} />);
    const slot = first.container.querySelector<HTMLElement>('[data-browser-slot]')!;
    slot.getBoundingClientRect = () => new DOMRect(10, 40, 400, 300);
    Object.defineProperty(slot, 'offsetParent', { get: () => document.body });
    window.dispatchEvent(new Event('resize'));
    await waitFor(() => expect(slot).toHaveAttribute('data-surface', 'live'));

    const second = render(<BrowserSurfaceSlot chatId="shared" refreshKey="page" bridge={bridge} />);
    await waitFor(() => expect(slot).toHaveAttribute('data-surface', 'passive'));
    first.rerender(
      <BrowserSurfaceSlot chatId="shared" refreshKey="page" bridge={bridge} fullScreen />,
    );
    await waitFor(() => expect(slot).toHaveAttribute('data-surface', 'live'));
    expect(presents.at(-1)?.bounds).toEqual({ x: 10, y: 40, width: 400, height: 300 });
    expect(second.container.querySelector('[data-browser-slot]')).toHaveAttribute(
      'data-surface',
      'passive',
    );
  });
});
