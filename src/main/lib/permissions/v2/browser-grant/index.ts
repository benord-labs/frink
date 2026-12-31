import { z } from 'zod';
import { isLoopbackHost, toOrigin } from '../../../../../shared/lib/browser/origin';
import { BROWSER_GRANT_TOOLS, type BrowserGrantTool } from '../../../../../shared/types/browser';
import { combineScopes, evalScope, resultFromCombined, type ScopedDocs } from '../eval-rules';
import type { PermissionRequest, PermissionResult } from '../types';

const grantInput = z.union([z.string(), z.object({ url: z.string() }).transform(({ url }) => url)]);
const GRANT_TOOLS: ReadonlySet<string> = new Set(Object.values(BROWSER_GRANT_TOOLS));

export function isBrowserGrantTool(tool: string): tool is BrowserGrantTool {
  return GRANT_TOOLS.has(tool);
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** The origin a grant request names: the input itself, or its `url` field. */
export function browserGrantOrigin(input: PermissionRequest['input']): string | null {
  const url = grantInput.safeParse(input);
  return url.success ? toOrigin(url.data) : null;
}

/**
 * Rule check for one origin. Loopback is always allowed; anything else goes through the
 * policy, project and user rules, matched literally against the origin string.
 *
 * A send is asked about on loopback too: an app on this computer can write to real people.
 */
export function checkBrowserGrant(
  tool: BrowserGrantTool,
  origin: string | null,
  docs: ScopedDocs,
): PermissionResult {
  const isSend = tool === BROWSER_GRANT_TOOLS.send;
  if (!isSend && origin !== null && isLoopbackOrigin(origin)) return { decision: 'allow' };
  const subject = origin ?? '';
  const result = resultFromCombined(
    combineScopes(
      evalScope(docs.policy, tool, subject),
      evalScope(docs.project, tool, subject),
      evalScope(docs.user, tool, subject),
    ),
    tool,
    subject,
  );
  if (result.decision === 'ask') {
    // An unreadable origin cannot be named in a rule, so the card offers only "Allow this time".
    result.prompt.suggestedRules = origin === null ? [] : [`${tool}(${origin})`];
  }
  return result;
}
