/** Endings under which anyone can take a name, as in `shop.co.uk`. */
const SHARED_ENDING = /^(ac|co|com|edu|go|gob|gouv|gov|ltd|ne|net|nom|or|org|plc)$/;

/** The part of an address its owner registered: `shop.example` in `www.shop.example`. */
function registered(host: string): string {
  const labels = host.split(':')[0].split('.');
  const [ending, country] = labels.slice(-2);
  const isShared = country?.length === 2 && SHARED_ENDING.test(ending);
  return labels.slice(isShared ? -3 : -2).join('.');
}
const hostname = (host: string): string => host.split(':')[0];
/** What people read as its name: `shop` in `www.shop.example`. */
const nameOf = (host: string): string => registered(host).split('.')[0];

/** How many letters to add, drop or swap to get from one to the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, char] of [...a].entries()) {
    const next = [i + 1];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (char === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The first of `known` that `host` could be mistaken for: a name within two letters of it, or one
 * that stands somewhere else in the address. Names under four letters are too alike to tell. */
export function resembledHost(host: string, known: string[]): string | null {
  const isLike = (other: string): boolean => {
    const name = nameOf(other);
    if (other === host || name.length < 4) return false;
    // Another part of the same site, though not the same name on another port.
    if (registered(host) === registered(other) && hostname(host) !== hostname(other)) return false;
    return host.includes(name) || distance(nameOf(host), name) <= 2;
  };
  return known.find(isLike) ?? null;
}
