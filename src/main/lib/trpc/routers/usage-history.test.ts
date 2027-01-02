import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { smallCallsDeps } from '../../provider/usage-history/small-calls';
import { usageHistoryRouter } from './usage-history';

const caller = usageHistoryRouter.createCaller({ getWindow: () => null });

it('says so when the small calls cannot be read, rather than that there were none', async () => {
  // A folder: it is there, but it can't be read as a file.
  smallCallsDeps.path = tmpdir;
  await expect(caller.smallCalls()).rejects.toThrow('EISDIR');
});
