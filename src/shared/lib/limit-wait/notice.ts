/** Limit messages are one-liners; anything longer is an agent quoting the phrase. */
export const MAX_LIMIT_TEXT_LENGTH = 300;

/** CLI copy may use a typographic apostrophe (U+2019) — normalize before phrase matching. */
export function normalizeLimitText(text: string): string {
  return text.toLowerCase().replace(/’/g, "'");
}

/** A notice starts with its limit phrase; a looser match would catch an agent quoting one. */
const NOTICE_PATTERN =
  /^\s*(you've hit your limit|you've hit the claude code usage limit|claude ai usage limit reached|usage limit reached|\d+-hour limit reached)/i;

/** True when a reply's whole text part IS the provider's limit notice, saved as its last part. */
export function isLimitNotice(text: string): boolean {
  return text.length <= MAX_LIMIT_TEXT_LENGTH && NOTICE_PATTERN.test(normalizeLimitText(text));
}
