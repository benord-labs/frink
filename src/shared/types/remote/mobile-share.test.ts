import { expect, it } from 'vitest';
import {
  type SavedShares,
  savedSharesSchema,
  sharedPayloadsSchema,
  type Share,
  type SharedPayload,
} from './mobile-share';

it('reads what the share extension left, and nothing half written', () => {
  const payload: SharedPayload = { value: 'https://market.example/item/42', shareType: 'url' };
  // The extension also writes fields of its own.
  expect(sharedPayloadsSchema.parse([{ ...payload, mimeType: 'text/plain' }])).toEqual([payload]);
  expect(sharedPayloadsSchema.safeParse([{ shareType: 'url' }]).success).toBe(false);
});

it('finds the shares it kept, photos and all', () => {
  const share: Share = {
    id: '1',
    text: 'is this a good deal?',
    photos: [{ uri: 'file:///lamp.jpg', name: 'lamp.jpg' }],
  };
  const kept: SavedShares = { taken: null, shares: [share] };
  expect(savedSharesSchema.parse(kept)).toEqual(kept);
  expect(savedSharesSchema.safeParse({ shares: [share] }).success).toBe(false);
});
