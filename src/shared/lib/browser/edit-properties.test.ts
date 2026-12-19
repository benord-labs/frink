import { describe, expect, it } from 'vitest';
import {
  EDIT_PROPERTIES,
  editValueSchema,
  formatColor,
  formatEditValue,
  nudgeValue,
  sharedValue,
  typedValue,
} from './edit-properties';

const valid = (property: string, value: string) =>
  editValueSchema.safeParse({ op: 'set', part: 'p1', property, value }).success;

describe('edit properties', () => {
  it('accepts only values the inspector can send', () => {
    expect(valid('padding-y', '-4px')).toBe(false);
    expect(valid('margin-x', '-4px')).toBe(true);
    expect(valid('font-weight', '950')).toBe(false);
    expect(valid('color', 'x'.repeat(201))).toBe(false);
    expect(valid('align-items', 'baseline')).toBe(false);
    expect(valid('words', 'x'.repeat(301))).toBe(false);
  });

  it('writes computed colours and gaps the way people read them, keeping wide-gamut colours', () => {
    expect(formatColor('rgb(15, 118, 110)')).toBe('#0f766e');
    expect(formatColor('rgba(0, 0, 0, 0)')).toBe('transparent');
    expect(formatColor('oklch(0.6 0.1 180)')).toBe('oklch(0.6 0.1 180)');
    expect(formatEditValue('gap', 'normal')).toBe('0px');
    expect(formatEditValue('padding-y', '12.3456px')).toBe('12.3px');
  });

  it('shows differing sides as mixed, and never nudges from a value that is not a number', () => {
    expect(sharedValue(['8px', '16px'])).toBeNull();
    expect(sharedValue(['8px', '8px'])).toBe('8px');
    expect(nudgeValue('padding-y', '', true, false)).toBeNull();
    expect(nudgeValue('padding-y', '10', true, true)).toBe('20px');
    expect(nudgeValue('padding-y', '0', false, false)).toBe('0px');
    expect(nudgeValue('font-weight', '900', true, false)).toBe('900');
    expect(nudgeValue('font-weight', '400', false, true)).toBe('300');
    expect(typedValue('font-size', '0')).toBeNull();
    expect(typedValue('font-size', '12.5')).toBe('12.5px');
    expect(typedValue('padding-y', '.5')).toBe('0.5px');
  });

  it('offers alignments that match what a page computes, so a default start is not a change', () => {
    expect(EDIT_PROPERTIES['text-align'].choices).toEqual(['start', 'center', 'end']);
    expect(EDIT_PROPERTIES['align-items'].choices).not.toContain('normal');
  });
});
