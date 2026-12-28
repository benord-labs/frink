import type { ReactElement } from 'react';
import type { BotAppRule, BotMode } from '../../../../../shared/types/bot';
import { useConfirm } from '@/components/ui/use-confirm';
import { sitesText } from '@/lib/bot/bot-text';
import { useBotChange } from '@/lib/bot/use-bot';
import { trpc } from '@/lib/trpc';
import { BotSection } from '../BotSection';
import { Choice } from '../Choice';

const MODES: ReadonlyArray<{ value: BotMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'ask', label: 'Ask me' },
  { value: 'auto', label: 'Automatic' },
];

function AppRow({ app: { appId, name, mode, sites, why } }: { app: BotAppRule }) {
  const setMode = trpc.bot.setAppMode.useMutation(useBotChange());
  const { confirm, confirmDialog } = useConfirm();
  const pick = async (next: BotMode): Promise<void> => {
    const isAllowed =
      next !== 'auto' ||
      (await confirm({
        title: `Let the bot work for ${name} without asking?`,
        description: `It will act on ${sitesText(sites)} as you, without asking first. That includes posting, sending messages and anything else ${name} asks for there.`,
        confirmLabel: 'Turn on Automatic',
        destructive: false,
      }));
    if (isAllowed) setMode.mutate({ appId, mode: next });
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {why && `${why} · `}
          {sitesText(sites)}
        </p>
      </div>
      <Choice
        label={`When ${name} asks for a job`}
        options={MODES}
        value={setMode.isPending ? setMode.variables.mode : mode}
        onChange={(next) => void pick(next)}
      />
      {confirmDialog}
    </li>
  );
}

/** What each app may have the bot do. */
export function BotApps({ apps }: { apps: BotAppRule[] }): ReactElement {
  return (
    <BotSection title="Apps" hint="Which of your apps can give the bot jobs.">
      {apps.length === 0 ? (
        <p className="text-sm text-muted-foreground">None of your apps uses the bot yet.</p>
      ) : (
        <ul>
          {apps.map((app) => (
            <AppRow key={app.appId} app={app} />
          ))}
        </ul>
      )}
    </BotSection>
  );
}
