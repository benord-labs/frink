import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { passthroughDeps } from '../../credentials/accounts';
import * as database from '../../db';
import { claudeCodeCredentials } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { AGENT_LOOKUPS, listProviders } from './agents';

let db: TestDb;
beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('who is signed in', () => {
  it('goes by a login that works, of any of its rows', async () => {
    const source = 'copilot-passthrough';
    db.insert(claudeCodeCredentials).values({ id: 'c', type: 'copilot', source }).run();
    const locate = vi.spyOn(passthroughDeps, 'locateAgent').mockResolvedValue('/bin/copilot');
    expect(await AGENT_LOOKUPS.isSignedIn('copilot')).toBe(true);
    expect(await AGENT_LOOKUPS.isSignedIn('opencode')).toBe(false);
    locate.mockResolvedValue(undefined);
    expect(await AGENT_LOOKUPS.isSignedIn('copilot')).toBe(false);
  });
});

describe('the models of a provider', () => {
  it('are the ones its picker has, but never Ultra', async () => {
    const isSignedIn = async (id: string) => id === 'claude-code';
    const [{ models }] = await listProviders({ ...AGENT_LOOKUPS, isSignedIn });
    expect(models['Opus 5.6']).toEqual(expect.arrayContaining(['opus-5.6', 'opus-5.6-high']));
    expect(JSON.stringify(models)).not.toContain('ultra');
  });
});
