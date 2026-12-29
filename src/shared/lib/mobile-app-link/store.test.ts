import { expect, it } from 'vitest';
import { storeFor, storesOf } from './store';

const APP = { id: 'stockroom', origin: 'http://127.0.0.1:4100' };

it('keeps what each app of each computer saved apart, and finds it again', () => {
  const store = storeFor('mac', APP);
  expect(store).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
  expect(storeFor('mac', { ...APP })).toBe(store);
  const others = [
    storeFor('studio', APP),
    storeFor('mac', { ...APP, id: 'notes' }),
    storeFor('mac', { ...APP, origin: 'http://127.0.0.1:4200' }),
  ];
  expect(new Set([store, ...others]).size).toBe(4);
});

it('tells by its name which computer a store belongs to', () => {
  expect(storeFor('mac', APP).startsWith(storesOf('mac'))).toBe(true);
  expect(storeFor('mac', { ...APP, id: 'notes' }).startsWith(storesOf('mac'))).toBe(true);
  expect(storeFor('studio', APP).startsWith(storesOf('mac'))).toBe(false);
});
