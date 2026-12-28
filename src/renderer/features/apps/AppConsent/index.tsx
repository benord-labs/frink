import type { AppCommands } from '../../../../shared/types/apps';
import { useAtomValue } from 'jotai';
import { botChatAtom } from '@/lib/bot/bot-chat';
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

type BotRequestProps = { name: string; bot: AppBotRequest; mode: BotMode };

const RULES: Record<BotMode, (bot: string, app: string) => string> = {
  ask: (bot) => `${bot} asks you before each job.`,
  auto: (bot) => `You said “Yes, always”, so ${bot} starts each job without asking.`,
  off: (bot, app) => `You told ${bot} to do nothing for ${app}, and that stays so.`,
};

/** Every site in full: on each one the bot acts as the owner. The reason is the app's own words. */
function BotRequest({ name, bot: { sites, why }, mode }: BotRequestProps) {
  const { name: botName } = useAtomValue(botChatAtom)?.profile ?? BOT_PROFILE;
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

type Props = {
  name: string;
  commands: AppCommands;
  bot?: AppBotRequest;
  /** The rule the app has for the bot after a yes. A new app starts with a question each time. */
  botMode?: BotMode;
};

/** What the user says yes to: every command and site in full, as plain text, never cut short. */
export function AppConsent({ name, commands, bot, botMode = 'ask' }: Props) {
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
      {bot && <BotRequest name={name} bot={bot} mode={botMode} />}
    </section>
  );
}
