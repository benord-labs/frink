import { describe, expect, it } from 'vitest';
import { isPlainObject, isRecord } from './is-transformable';

describe('isRecord', () => {
  it('is false for null, arrays, and primitives', () => {
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord('x')).toBe(false);
    expect(isRecord(1)).toBe(false);
  });

  it('is true for plain objects and, unlike isPlainObject, class instances', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(new Date())).toBe(true);
    expect(isPlainObject(new Date())).toBe(false);
  });
});
