import { expect, it } from 'vitest';
import { briefRouter } from '.';

it('opens no page it doesn’t know', async () => {
  const caller = briefRouter.createCaller({ getWindow: () => null });
  // @ts-expect-error The panel sends only the views it has.
  await expect(caller.openTarget({ view: 'somewhere' })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
});
