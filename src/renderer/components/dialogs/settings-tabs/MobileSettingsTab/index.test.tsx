// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileSettingsTab } from './index';

const mutation = { mutate: vi.fn(), isPending: false };
const access = vi.hoisted(() => ({ enabled: false }));
const saveStayAwake = vi.hoisted(() => vi.fn());

// oxlint-disable-next-line anti-slop/no-module-mocking -- the tRPC client needs Electron's preload; the tab reads mobile access status and its switches
vi.mock('@/lib/trpc', () => ({
  trpc: {
    useUtils: () => ({ power: { stayAwakeForPhone: { invalidate: vi.fn() } } }),
    power: {
      stayAwakeForPhone: { useQuery: () => ({ data: undefined }) },
      setStayAwakeForPhone: {
        useMutation: () => ({ mutate: saveStayAwake, isPending: false }),
      },
    },
    mobile: {
      status: {
        useQuery: () => ({
          isLoading: false,
          data: { enabled: access.enabled, running: false, relayConnected: false, devices: [] },
        }),
      },
      enable: { useMutation: () => mutation },
      disable: { useMutation: () => mutation },
      revoke: { useMutation: () => mutation },
      pair: { useMutation: () => mutation },
    },
  },
}));

beforeEach(() => {
  access.enabled = false;
  saveStayAwake.mockClear();
});
afterEach(cleanup);

describe('MobileSettingsTab', () => {
  it('offers the iPhone app download before mobile access is turned on', () => {
    render(<MobileSettingsTab />);

    expect(screen.getByText('Get the iPhone app')).toBeInTheDocument();
    expect(screen.getByText(/open frink\.dev\/ios on your phone/)).toBeInTheDocument();
    const qr = screen.getByTitle('Scan to get Frink for iPhone').closest('svg');
    expect(qr).toBeInTheDocument();
    expect(screen.queryByText('Pair your iPhone')).not.toBeInTheDocument();
  });

  it('offers to stay awake for the phone, on by default, once access is on', () => {
    const name = 'Stay awake for my phone';
    const { unmount } = render(<MobileSettingsTab />);
    expect(screen.queryByRole('switch', { name })).not.toBeInTheDocument();
    unmount();

    access.enabled = true;
    render(<MobileSettingsTab />);
    const stayAwake = screen.getByRole('switch', { name });
    expect(stayAwake).toBeChecked();
    expect(stayAwake).toHaveAccessibleDescription(/plugged in.*lid.*unless a display is attached/);
    fireEvent.click(stayAwake);
    expect(saveStayAwake).toHaveBeenCalledWith({ enabled: false });
  });
});
