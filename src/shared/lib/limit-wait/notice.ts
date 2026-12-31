/** Limit messages are one-liners; anything longer is an agent quoting the phrase. */
export const MAX_LIMIT_TEXT_LENGTH = 300;

/** CLI copy may use a typographic apostrophe (U+2019) — normalize before phrase matching. */
export function normalizeLimitText(text: string): string {
  return text.toLowerCase().replace(/’/g, "'");
}

/** The names Claude itself gives a limit. An agent may speak of some other one, such as an API's. */
const NAMES = String.raw`(?:\d+-hour|session|usage|weekly|(?:(?:org|group|channel)'s )?monthly(?: usage| spend)?|(?:fable|opus|sonnet|haiku)(?: \d+(?:\.\d+)?)?)`;
/** After a known name the notice stops or goes on to what can be done. A name not known yet counts
 * only with a reset time and its time zone. The fast limit only ends fast mode. */
const HIT_LIMIT = new RegExp(
  String.raw`you've (?:hit your limit\b|(?:hit|reached) your (?:${NAMES} limit(?: for this week)?(?=$|\.| [·∙] )|(?:(?!fast )[^\s·]+ ){1,3}limit [·∙] resets [^·]+ \([\w/+-]+\)$))`,
);

/** True when the text says a limit was hit, in the words of any window. Takes normalized text. */
export const saysLimitHit = (normalized: string): boolean => HIT_LIMIT.test(normalized);

/** A notice starts with its limit phrase; a looser match would catch an agent quoting one. */
const NOTICE_PATTERN =
  /^(you've hit the claude code usage limit|claude ai usage limit reached|usage limit reached|\d+-hour limit reached)/;

/** True when a reply's whole text part IS the provider's limit notice, saved as its last part. */
export function isLimitNotice(text: string): boolean {
  if (text.length > MAX_LIMIT_TEXT_LENGTH) return false;
  const normalized = normalizeLimitText(text).trimStart();
  return NOTICE_PATTERN.test(normalized) || normalized.search(HIT_LIMIT) === 0;
}
