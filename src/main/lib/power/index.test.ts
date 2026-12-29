import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BATTERY_FRESH_MS, createKeepAwakeService, type PowerApi } from './index';
import { _resetWorkActivityForTests, reportWork } from './work-activity';

function fakePower() {
  const monitor = new EventEmitter();
  const power: PowerApi = {
    blocker: { start: vi.fn(() => 11), stop: vi.fn() },
    isOnBattery: () => false,
    watchPowerSource: ({ onBattery, onAc }) => {
      monitor.on('on-battery', onBattery).on('on-ac', onAc);
      return () => monitor.off('on-battery', onBattery).off('on-ac', onAc);
    },
    onQuit: (listener) => {
      monitor.on('will-quit', listener);
      return () => monitor.off('will-quit', listener);
    },
    readBatteryPercent: async () => null,
  };
  return { power, monitor };
}

function setup() {
  const { power, monitor } = fakePower();
  let stored: boolean | undefined;
  let phoneStored: boolean | undefined;
  const service = createKeepAwakeService(
    power,
    { get: () => stored, set: (enabled) => (stored = enabled) },
    { get: () => phoneStored, set: (enabled) => (phoneStored = enabled) },
  );
  return {
    service,
    power,
    monitor,
    blocker: power.blocker,
    stored: () => stored,
    phoneStored: () => phoneStored,
  };
}

beforeEach(() => _resetWorkActivityForTests());
afterEach(() => vi.useRealTimers());

describe('keep awake service', () => {
  it('holds the blocker for reported work, on by default', () => {
    const { service, blocker } = setup();
    expect(service.isEnabled()).toBe(true);
    service.start();
    reportWork('flow-nodes', true);
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });

  it('picks up work that was already live when it started', () => {
    const { service, blocker } = setup();
    reportWork('agent-turns', true);
    service.start();
    service.start();
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });

  it('saves the setting and releases at once when it is turned off mid-run', () => {
    const { service, blocker, stored } = setup();
    service.start();
    reportWork('background-waits', true);
    expect(service.setEnabled(false)).toBe(false);
    expect(blocker.stop).toHaveBeenCalledWith(11);
    expect(stored()).toBe(false);
    expect(service.isEnabled()).toBe(false);
  });

  it('releases on quit by itself and detaches every listener', () => {
    const { service, blocker, monitor } = setup();
    service.start();
    reportWork('agent-turns', true);
    monitor.emit('will-quit');
    expect(blocker.stop).toHaveBeenCalledWith(11);
    expect(monitor.eventNames()).toEqual([]);

    reportWork('agent-turns', false);
    reportWork('agent-turns', true);
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });
});

describe('keep awake for a paired phone', () => {
  it('holds an idle computer once a phone is paired, on by default', () => {
    const { service, blocker } = setup();
    service.start();
    expect(blocker.start).not.toHaveBeenCalled();
    reportWork('paired-phone', true);
    expect(service.isPhoneEnabled()).toBe(true);
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });

  it('saves its own setting and holds nothing for the phone while it is off', () => {
    const { service, blocker, stored, phoneStored } = setup();
    service.start();
    expect(service.setPhoneEnabled(false)).toBe(false);
    reportWork('paired-phone', true);
    expect(blocker.start).not.toHaveBeenCalled();
    expect([phoneStored(), stored()]).toEqual([false, undefined]);

    service.setPhoneEnabled(true);
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });
});

describe('battery percent', () => {
  it('is read only on battery, once a minute however often phones ask', async () => {
    vi.useFakeTimers();
    const { service, power } = setup();
    let onBattery = false;
    power.isOnBattery = () => onBattery;
    const read = vi.fn(async (): Promise<number | null> => 64);
    power.readBatteryPercent = read;
    expect(await service.batteryPercent()).toBeNull();
    expect(read).not.toHaveBeenCalled();

    onBattery = true;
    expect(await service.batteryPercent()).toBe(64);
    read.mockResolvedValue(63);
    expect(await service.batteryPercent()).toBe(64);
    vi.advanceTimersByTime(BATTERY_FRESH_MS);
    expect(await service.batteryPercent()).toBe(63);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('is unknown when the reading fails', async () => {
    const { service, power } = setup();
    power.isOnBattery = () => true;
    power.readBatteryPercent = () => Promise.reject(new Error('pmset timed out'));
    expect(await service.batteryPercent()).toBeNull();
  });
});
