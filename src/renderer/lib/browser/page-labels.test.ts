import { describe, expect, it } from 'vitest';
import type { EmulationState } from '../../../shared/types/browser';
import { resolveAddressBarInput } from '../../../shared/lib/browser/origin';
import { addressText, emulationLabel, isDefaultEmulation, rotatedViewport } from './page-labels';

describe('emulation labels', () => {
  it('names a preset, its size and every setting that differs from the default', () => {
    const emulation: EmulationState = {
      viewport: 'iphone-12-pro',
      colorScheme: 'dark',
      network: 'slow-3g',
      cpuSlowdown: 4,
      reducedMotion: true,
    };
    expect(emulationLabel(emulation)).toBe(
      'iPhone 12 Pro · 390×844 · Dark · Slow 3G · 4× slower · Reduced motion',
    );
    expect(isDefaultEmulation(emulation)).toBe(false);
  });

  it('shows only the size of a custom viewport and nothing for the default', () => {
    expect(emulationLabel({ viewport: { width: 800, height: 600, mobile: false } })).toBe(
      '800×600',
    );
    expect(emulationLabel({ colorScheme: 'light' })).toBe('Light');
    expect(emulationLabel({})).toBe('');
    expect(isDefaultEmulation({})).toBe(true);
  });

  it('rotates a preset into a custom size and leaves a panel-filling page alone', () => {
    expect(rotatedViewport({ viewport: 'iphone-12-pro' })).toEqual({
      viewport: { width: 844, height: 390, mobile: true },
    });
    expect(rotatedViewport({})).toBeNull();
  });
});

describe('addressText', () => {
  it('leaves out only the scheme the address field adds back on Enter', () => {
    const urls = [
      'http://localhost:5173/signup?step=2',
      'https://example.com/',
      'https://example.com/docs#intro',
      'http://example.com/plain-http',
      'https://localhost:8443/',
      'http://127.0.0.1:3000/',
    ];
    expect(urls.map(addressText)).toEqual([
      'localhost:5173/signup?step=2',
      'example.com',
      'example.com/docs#intro',
      'http://example.com/plain-http',
      'https://localhost:8443/',
      '127.0.0.1:3000',
    ]);
    for (const url of urls) expect(resolveAddressBarInput(addressText(url))).toBe(url);
  });
});
