import { describe, expect, it } from 'vitest';
import { noticedRouter } from '.';

const caller = noticedRouter.createCaller({ getWindow: () => null });

describe('noticing, asked by the page', () => {
  it('can’t be turned on or read in a Frink that people install', async () => {
    await expect(caller.turnOn()).rejects.toThrow('nothing to notice with');
    await expect(caller.page()).rejects.toThrow('nothing to notice with');
    await expect(caller.find({ query: 'invoice' })).rejects.toThrow('nothing to notice with');
  });

  it('takes a length that has passed, never one that lies ahead', async () => {
    await expect(caller.forget({ length: -600_000 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(caller.pause({ length: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
