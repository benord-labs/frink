import { afterEach, describe, expect, it } from 'vitest';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { checkPermission, resetDocsLoader, setDocsLoader } from '../check';
import { EMPTY_DOCS, type ScopedDocs } from '../eval-rules';
import type { PermissionsDoc } from '../types';

const GITHUB = 'https://github.com';
const noRules: PermissionsDoc = { allow: [], deny: [], ask: [] };

function docs(scope: keyof ScopedDocs, doc: Partial<PermissionsDoc>): ScopedDocs {
  return { ...EMPTY_DOCS, [scope]: { ...noRules, ...doc } };
}

function check(tool: string, url: string, loaded: ScopedDocs = EMPTY_DOCS) {
  setDocsLoader(async () => loaded);
  return checkPermission({ tool, input: { url }, projectId: 'p1', projectPath: '/proj' });
}

afterEach(() => resetDocsLoader());

describe('browser grants through checkPermission', () => {
  it.each([
    'http://localhost:5173',
    'http://127.0.0.2:3000',
    'http://[::1]:8080',
    'http://app.localhost',
  ])('allows loopback %s with no rule, even under a tool-wide deny', async (url) => {
    const denyAll = docs('policy', { deny: ['BrowserOrigin'] });
    expect(await check('BrowserOrigin', url, denyAll)).toEqual({ decision: 'allow' });
  });

  it('asks about a message on this computer too: an app here can write to real people', async () => {
    const result = await check('BrowserSend', 'http://localhost:4000/chat');
    expect(result).toMatchObject({ decision: 'ask' });
  });

  it('asks for an unknown site and suggests a rule naming exactly that origin', async () => {
    const result = await check('BrowserOrigin', 'https://GitHub.com/org/repo?q=1');
    expect(result).toMatchObject({
      decision: 'ask',
      prompt: { tool: 'BrowserOrigin', suggestedRules: [`BrowserOrigin(${GITHUB})`] },
    });
  });

  it.each(['policy', 'project', 'user'] as const)(
    'honours a %s allow rule for the origin',
    async (scope) => {
      const allow = docs(scope, { allow: [`BrowserOrigin(${GITHUB})`] });
      expect(await check('BrowserOrigin', `${GITHUB}/pulls`, allow)).toEqual({ decision: 'allow' });
      expect(await check('BrowserOrigin', 'https://gist.github.com', allow)).toMatchObject({
        decision: 'ask',
      });
    },
  );

  it.each(['policy', 'project', 'user'] as const)(
    'honours a %s deny rule over an allow',
    async (scope) => {
      const loaded: ScopedDocs = {
        ...EMPTY_DOCS,
        user: { ...noRules, allow: [`BrowserOrigin(${GITHUB})`] },
      };
      loaded[scope] = { ...loaded[scope], deny: [`BrowserOrigin(${GITHUB})`] };
      expect(await check('BrowserOrigin', GITHUB, loaded)).toMatchObject({
        decision: 'deny',
        reason: { kind: 'rule:deny', tier: scope },
      });
    },
  );

  it('keeps an ask rule asking even when another scope allows', async () => {
    const loaded: ScopedDocs = {
      policy: noRules,
      project: { ...noRules, ask: [`BrowserOrigin(${GITHUB})`] },
      user: { ...noRules, allow: [`BrowserOrigin(${GITHUB})`] },
    };
    expect(await check('BrowserOrigin', GITHUB, loaded)).toMatchObject({
      decision: 'ask',
      prompt: { reason: 'rule:ask' },
    });
  });

  it('does not let a site grant cover running code on it', async () => {
    const allowSite = docs('project', { allow: [`BrowserOrigin(${GITHUB})`] });
    expect(await check('BrowserEval', GITHUB, allowSite)).toMatchObject({ decision: 'ask' });
    const allowEval = docs('project', { allow: [`BrowserEval(${GITHUB})`] });
    expect(await check('BrowserEval', GITHUB, allowEval)).toEqual({ decision: 'allow' });
    expect(await check('BrowserOrigin', GITHUB, allowEval)).toMatchObject({ decision: 'ask' });
  });

  it('is not covered by a blanket allow on Frink tools', async () => {
    const allowMcp = docs('user', { allow: [frinkToolPartName('*')] });
    expect(await check('BrowserOrigin', GITHUB, allowMcp)).toMatchObject({ decision: 'ask' });
  });

  it('offers no rule to save when the input names no web origin', async () => {
    const result = await check('BrowserOrigin', 'file:///etc/passwd');
    expect(result).toMatchObject({ decision: 'ask', prompt: { suggestedRules: [] } });
  });
});
