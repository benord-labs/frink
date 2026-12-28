import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { ChevronLeft } from 'lucide-react';
import { lazy, type ReactElement, Suspense } from 'react';
import { type BotPage, botHomeAtom } from '@/lib/bot/bot-chat';
import { useBotWork } from '@/lib/bot/use-bot-work';

const BrowserPanel = lazy(() =>
  import('@/features/browser').then((m) => ({ default: m.BrowserPanel })),
);

type Props = { page: BotPage; isPaneActive: boolean; onBack: () => void };

/** A page of the bot's, live, where the pane was. While a job waits for the person to deal with
 * something on it, "I'm done" sends the job on its way. */
export function BotBrowser({ page, isPaneActive, onBack }: Props): ReactElement {
  const { answer } = useBotWork();
  const home = useAtomValue(botHomeAtom);
  const item = home?.items.find(({ id }) => id === page.itemId);
  const isWaiting = item?.state === 'needs_you' && item.ask !== 'question';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-2 pt-2">
        <Button
          variant="ghost"
          size="sm"
          // The page has a Back of its own.
          aria-label={`Back to ${home?.profile.name}`}
          className="gap-1 pl-1.5"
          onClick={onBack}
        >
          <ChevronLeft className="size-4" aria-hidden />
          Back
        </Button>
        {item && isWaiting && (
          <Button
            size="sm"
            className="rounded-full"
            onClick={() => {
              answer(item.id, 'I’m done');
              onBack();
            }}
          >
            I’m done
          </Button>
        )}
      </div>
      <Suspense fallback={null}>
        <BrowserPanel chatId={page.chatId} cwd={null} isPaneActive={isPaneActive} />
      </Suspense>
    </div>
  );
}
