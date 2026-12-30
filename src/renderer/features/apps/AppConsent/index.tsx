import type { AppCommands } from '../../../../shared/types/apps';
import { useAtomValue } from 'jotai';
import { botChatAtom } from '@/lib/bot/bot-chat';
import { sitesText } from '../../../../shared/lib/bot/sites-text';
import { type AppBotRequest, BOT_PROFILE, type BotMode } from '../../../../shared/types/bot';

function CommandLine({ label, command }: { label: string; command: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-foreground wrap-anywhere">
        {command}
      </dd>
    </div>
  );
}

type BotRequestProps = { name: string; botName: string; bot: AppBotRequest };

const RULES: Record<BotMode, (bot: string, app: string) => string> = {
  ask: (bot) => `${bot} asks you before each job.`,
  auto: (bot) => `You said “Yes, always”, so ${bot} starts each job without asking.`,
  off: (bot, app) => `You told ${bot} to do no jobs for ${app}, and that stays so.`,
};

/** Every site in full: on each one the bot acts as the owner. The reason is the app's own words. */
function BotJobs({
  name,
  botName,
  bot: { sites, why },
  mode,
}: BotRequestProps & { mode: BotMode }) {
  return (
    <>
      <h3 className="pt-1 text-sm font-medium text-foreground">{botName} will work for it</h3>
      <dl className="space-y-3 text-sm wrap-anywhere">
        {why && (
          <div>
            <dt className="text-xs text-muted-foreground">What {name} wants it for</dt>
            <dd className="mt-1 text-foreground">{why}</dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-muted-foreground">Where it can act as you</dt>
          {sites.map((site) => (
            <dd key={site} className="mt-1 text-foreground">
              {site}
            </dd>
          ))}
        </div>
      </dl>
      <p className="text-sm text-muted-foreground">{RULES[mode](botName, name)}</p>
    </>
  );
}

const quoted = (words: string[]): string => words.map((each) => `“${each}”`).join(', ');

/** What the app will tell, in the words of its file, and which of it stays off. */
function BotNews({ name, botName, bot, muted }: BotRequestProps & { muted: string[] }) {
  const listed = Object.entries(bot.tells ?? {});
  const isWork = ([event]: [string, string]) => bot.gives?.includes(event) ?? false;
  const work = listed.filter((news) => isWork(news) && !muted.includes(news[0]));
  const all = listed.filter((news) => !isWork(news) || muted.includes(news[0]));
  const on = all.filter(([event]) => !muted.includes(event)).map(([, words]) => words);
  const off = all.filter(([event]) => muted.includes(event)).map(([, words]) => words);
  return (
    <div className="space-y-1 text-sm text-foreground wrap-anywhere">
      {on.length > 0 && <p>{`${botName} will tell you when ${name} says: ${quoted(on)}.`}</p>}
      {work.length > 0 && (
        <p>{`${botName} will start by itself when ${name} says: ${quoted(work.map(([, words]) => words))}. It asks you before it sends, buys or deletes anything.`}</p>
      )}
      {off.length > 0 && (
        <p className="text-muted-foreground">{`You turned this off, and it stays off: ${quoted(off)}.`}</p>
      )}
      {bot.sites.length === 0 && !bot.reads && bot.why && (
        <p className="text-muted-foreground">{bot.why}</p>
      )}
    </div>
  );
}

/** The sites the app reads by itself. On those its own script sees what the owner sees. */
function PageReads({ name, bot, isOff }: Omit<BotRequestProps, 'botName'> & { isOff: boolean }) {
  return (
    <>
      <h3 className="pt-1 text-sm font-medium text-foreground">What {name} will do by itself</h3>
      <div className="space-y-1 text-sm text-foreground wrap-anywhere">
        <p>{`Read pages on ${sitesText(bot.reads ?? [])} in your browser, signed in as you`}</p>
        {bot.sites.length === 0 && bot.why && <p className="text-muted-foreground">{bot.why}</p>}
        {isOff && <p className="text-muted-foreground">You turned this off, and it stays off.</p>}
      </div>
    </>
  );
}

type Props = {
  name: string;
  commands: AppCommands;
  bot?: AppBotRequest;
  /** The rule the app has for the bot after a yes. A new app starts with a question each time. */
  botMode?: BotMode;
  /** Ids of its news that the owner turned off before. */
  botMuted?: string[];
};

/** What the user says yes to: every command, site and piece of news in full, as plain text, never cut
 * short. */
export function AppConsent({ name, commands, bot, botMode = 'ask', botMuted = [] }: Props) {
  const { name: botName } = useAtomValue(botChatAtom)?.profile ?? BOT_PROFILE;
  const asked = bot && { name, botName, bot };
  return (
    <section className="space-y-3 text-left">
      <h3 className="text-sm font-medium text-foreground">Frink will run</h3>
      <dl className="space-y-3">
        {commands.setup !== null && <CommandLine label="To set it up" command={commands.setup} />}
        <CommandLine label="To start it" command={commands.start} />
      </dl>
      <p className="text-sm text-muted-foreground">
        {name} runs on this computer with the same access you have, so only add apps you trust.
      </p>
      {asked && asked.bot.sites.length > 0 && <BotJobs {...asked} mode={botMode} />}
      {asked?.bot.reads && <PageReads name={name} bot={asked.bot} isOff={botMode === 'off'} />}
      {asked?.bot.tells && <BotNews {...asked} muted={botMuted} />}
    </section>
  );
}
