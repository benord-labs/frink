import { parseRule } from '../../../shared/lib/rule-parser';
import { BROWSER_GRANT_TOOLS } from '../../../shared/types/browser';
import { pageHost } from '../../../shared/types/chat-artifacts';

const BROWSER_RULE_LABELS: ReadonlyMap<string, (host: string) => string> = new Map([
  [BROWSER_GRANT_TOOLS.site, (host: string) => `${host} in the browser`],
  [BROWSER_GRANT_TOOLS.script, (host: string) => `Run scripts on ${host}`],
]);

/** A browser permission rule in plain words, e.g. "example.com in the browser"; null for others. */
export function browserRuleLabel(rule: string): string | null {
  const parsed = parseRule(rule);
  if ('error' in parsed || !parsed.content) return null;
  const label = BROWSER_RULE_LABELS.get(parsed.tool);
  return label ? label(pageHost(parsed.content) || parsed.content) : null;
}
