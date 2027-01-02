/** Without letters and digits that look alike, for whoever has to type it over. */
const CHARACTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A password nobody can guess. The dashes and its mix of characters are for sites that ask for them. */
export function strongPassword(): string {
  const picks = crypto.getRandomValues(new Uint32Array(18));
  const picked = Array.from(picks, (pick) => CHARACTERS[pick % CHARACTERS.length]).join('');
  const hasAll = [/[a-z]/, /[A-Z]/, /\d/].every((kind) => kind.test(picked));
  return hasAll ? (picked.match(/.{6}/g) ?? []).join('-') : strongPassword();
}
