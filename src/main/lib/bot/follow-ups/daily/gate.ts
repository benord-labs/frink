import { noteShown, saidLately } from '../../home/consent';
import { botHost } from '../../host';
import type { MayLook } from '../../scope';
import { readMemory } from '../../store';
import { keepOut } from './kept-out';
import { readsIn, sayOfLook } from './notice';

// What the owner lets the look into they can say in any words, so the look itself says what they mean,
// before it has read anything. Code holds it to that, and only ever closes more because of it.

const MESSAGES = 16;
const CLOSED =
  'Closed: first say with bot_may_look what the owner lets you into. Needed again once they wrote something.';
const STAY_OUT = 'The owner keeps you out of this service. Leave it alone.';

/** What they wrote that may close a service. */
const readWords = () => ({
  instructions: readMemory(botHost.getDatabase()),
  wroteLately: saidLately(MESSAGES),
});
const theirWords = (): string => JSON.stringify(readWords());

/** Only what the owner really wrote is shown to them as their words. */
function quoted(because = ''): string | undefined {
  const quote = because.trim();
  const { instructions, wroteLately } = readWords();
  return quote && [instructions, ...wroteLately].some((text) => text.includes(quote))
    ? quote
    : undefined;
}

/** The key of the question whether the bot may look in a service once a day. */
export const mayLookKey = (name: string): string => `own_looks:${name}`;

type Answer = MayLook['services'][number];

/** Closes what the look is to stay out of, for the next ones too, and tells the owner once why. */
function close({ service, stayOut, because }: Answer): void {
  const rule = quoted(because);
  keepOut(service, rule);
  const why = rule ? `: “${rule}”` : '.';
  if (stayOut === 'yes') {
    sayOfLook(
      `I leave your ${service} alone when I look through things once a day, as you told me${why} If you want me to look there after all, tell me.`,
    );
    return;
  }
  sayOfLook(
    `I’m not sure you want me in your ${service}, so I stay out of it${why} May I look there once a day? Say yes if I may.`,
  );
  noteShown(mayLookKey(service));
}

/** The gate of one look: every service is closed until it said what the owner lets it into, and again
 * once they wrote anything since. */
export function openGate(reached: string[], onRead: (name: string) => void) {
  let known = theirWords();
  let answeredOn: string | null = null;
  let open: string[] = [];
  const read = new Set<string>();
  return {
    closed(name: string): string | null {
      if (answeredOn !== theirWords()) return CLOSED;
      if (!open.includes(name) || !readsIn().includes(name)) return STAY_OUT;
      read.add(name);
      onRead(name);
      return null;
    },
    mayLook({ services }: MayLook): string {
      const now = theirWords();
      if (now !== known) {
        known = now;
        throw new Error(`The owner wrote something since. Say it again, going by this:\n${now}`);
      }
      const answers = (name: string) => services.filter(({ service }) => service === name);
      const unsaid = reached.filter((name) => answers(name).length === 0);
      if (unsaid.length > 0) throw new Error(`Say it of each one. Missing: ${unsaid.join(', ')}.`);
      const out = reached.flatMap(
        (name) => answers(name).find((each) => each.stayOut !== 'no') ?? [],
      );
      const isNew = ({ service }: Answer) => readsIn().includes(service);
      for (const answer of out.filter(isNew)) close(answer);
      open = reached.filter((name) => !out.some(({ service }) => service === name));
      answeredOn = now;
      const silent = out.flatMap(({ service }) => (read.has(service) ? [service] : []));
      const forget =
        silent.length > 0 ? ` Say nothing of what you saw in ${silent.join(', ')}.` : '';
      return `You may read in: ${open.join(', ') || 'none of them'}.${forget} Frink tells the owner what you leave alone, so you need not.`;
    },
  };
}
