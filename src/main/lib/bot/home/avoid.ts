/** Words in many addresses, which name no site. */
const COMMON = new Set(['www', 'com', 'org', 'net', 'gov', 'edu', 'mil', 'app']);

/** What people call a site: "shop" for https://www.shop.example. */
function nameOf(hostname: string): string | undefined {
  return hostname
    .split('.')
    .slice(0, -1)
    .findLast((label) => label.length > 2 && !COMMON.has(label));
}

/** Whether a text names a site, by its address or by what people call it. */
export function namesSite(text: string, origin: string): boolean {
  const { hostname } = new URL(origin);
  const name = nameOf(hostname);
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu) ?? [];
  return words.some((word) => {
    const isAddress = word.includes('.') && (hostname === word || hostname.endsWith(`.${word}`));
    return isAddress || word === hostname || word === name;
  });
}

/** Whether a text has an app's name in it, as a word of its own. */
export function namesApp(text: string, app: string): boolean {
  const name = app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

const FORBIDS =
  /\b(?:avoid|ignore|skip|block|(?:stay|keep) (?:off|away|out)|off[- ]limits|leave\b.*\balone|(?:never|do not|don['’]?t|not to|no)\b.*\b(?:use|open|visit|go|look|touch|browse|read|search|check|access|enter))\b/i;

/** Whether a sentence of the owner's instructions says to stay off a site. */
export const rulesOut = (memory: string, origin: string): boolean =>
  memory
    .split(/\n|[.!?;](?=\s|$)/)
    .some((sentence) => FORBIDS.test(sentence) && namesSite(sentence, origin));
