import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { botHost } from '../../host';
import { readMemory } from '../../store';
import { localTime } from '../../when';

const KEY = 'bot.dailyLookKeptOut';

/** A service the daily look is closed to, or was let into again. `rule` are the owner's words that closed
 * it, and `isLine` says that they stand in their instructions: it opens once they take them out there. */
type Said = { isOut: boolean; rule?: string; isLine?: boolean; at: number };
type All = Partial<Record<string, Said>>;

const read = (): All => getPreference<All>(botHost.getDatabase(), KEY) ?? {};
const save = (name: string, said: Omit<Said, 'at'>): void =>
  setPreference(botHost.getDatabase(), KEY, {
    ...read(),
    [name]: { ...said, at: botHost.now() },
  });

const isInInstructions = (rule: string): boolean =>
  readMemory(botHost.getDatabase()).includes(rule);

/** Closes a service to the daily look. Nothing the bot does by itself opens it again. */
export const keepOut = (name: string, rule?: string): void =>
  save(name, { isOut: true, rule, isLine: !!rule && isInInstructions(rule) });

/** The owner said yes to this one. */
export const letIn = (name: string): void => save(name, { isOut: false, rule: read()[name]?.rule });

/** The bot drops this line of the instructions. What it closed stays closed until the owner says yes. */
export function outliveLine(line: string): void {
  for (const [name, said] of Object.entries(read())) {
    if (said?.isOut && said.isLine && line.includes(said.rule ?? '')) {
      save(name, { ...said, isLine: false });
    }
  }
}

/** The services the daily look is closed to, each with the owner's words that did it where there are
 * some. */
export const keptOut = (): Array<{ name: string; rule?: string }> =>
  Object.entries(read()).flatMap(([name, said]) => {
    const isOver = said?.isLine && !isInInstructions(said.rule ?? '');
    return said?.isOut && !isOver ? [{ name, rule: said.rule }] : [];
  });

/** Those of them that are connected, so that the bot can say why it does not look there. */
export const connectedKeptOut = (): ReturnType<typeof keptOut> => {
  const connected = botHost.servicesLookedIn();
  return keptOut().filter(({ name }) => connected.includes(name));
};

/** Those the daily look is not closed to, of the ones connected now. */
export const looksIn = (): string[] => {
  const out = keptOut().map(({ name }) => name);
  return botHost.servicesLookedIn().filter((name) => !out.includes(name));
};

/** The yes of the owner for a service, so that older words of theirs do not close it once more. */
export const lettings = (): Array<{ name: string; at: string; although?: string }> =>
  Object.entries(read()).flatMap(([name, said]) =>
    said && !said.isOut ? [{ name, at: localTime(said.at), although: said.rule }] : [],
  );
