import { dayAndClock } from '../../../shared/lib/bot/clock';
import { claudeLogin } from './store';
import { botHost } from './host';
import { readProfile } from './home/store';

/** Clear of the provider's own boundary, as for a chat that carries on after its limit. */
const AFTER_RESET_MS = 60_000;
/** How often to try when nobody said when the limit resets. A try that fails uses nothing up. */
const TRY_AGAIN_MS = 30 * 60_000;
/** One limit is told once, however many tries it takes. */
const TELL_AGAIN_MS = 5 * 60 * 60_000;

type Hold = { until: number; login: string };

let hold: Hold | null = null;
let toldAt = -Infinity;

/** Somebody else may sign in to the login meanwhile, whose own limit is not reached. */
export const loginNow = (): string =>
  `${claudeLogin(botHost.getDatabase())} ${botHost.claudeAccount()}`;

/** Until when no job can start, as Claude's usage limit is reached; null when they can. */
export function heldUntil(): number | null {
  if (hold && (botHost.now() >= hold.until || hold.login !== loginNow())) hold = null;
  return hold?.until ?? null;
}

/** Holds all jobs until the limit resets, and tells the owner so once. `login` is the one the turn
 * began on: when the owner has picked another since, that one still has room. */
export function holdForLimit(resetsAt: number | null, login = loginNow()): void {
  if (login !== loginNow()) return;
  const now = botHost.now();
  const isKnown = resetsAt !== null && resetsAt > now;
  const until = isKnown ? resetsAt + AFTER_RESET_MS : now + TRY_AGAIN_MS;
  hold = { until, login };
  if (now - toldAt < TELL_AGAIN_MS) return;
  toldAt = now;
  const when = isKnown
    ? `at ${dayAndClock(new Date(until), new Date(now))}`
    : 'once there is room again';
  const { name } = readProfile(botHost.getDatabase());
  botHost.notify(name, `Claude’s usage limit is reached. My jobs go on ${when}.`);
}

export function forgetLimit(): void {
  hold = null;
  toldAt = -Infinity;
}
