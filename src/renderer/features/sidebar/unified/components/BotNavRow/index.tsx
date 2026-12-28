import { useAtomValue, useSetAtom } from 'jotai';
import { Bot } from 'lucide-react';
import type { ReactElement } from 'react';
import { activeOverlayAtom } from '@/lib/atoms';
import { openDestinationAtom } from '@/lib/atoms/agent-navigation-atoms';
import { jobsNeedingOwner } from '@/lib/bot/bot-jobs';
import { useBot } from '@/lib/bot/use-bot';
import { SidebarNavRow } from '../../../components/SidebarNavRow';

/** Opens the Bot page, with how many of its jobs wait for the owner. */
export function BotNavRow(): ReactElement {
  const { data } = useBot();
  const isActive = useAtomValue(activeOverlayAtom) === 'bot';
  const openDestination = useSetAtom(openDestinationAtom);
  const count = jobsNeedingOwner(data?.jobs ?? []).length;
  return (
    <SidebarNavRow
      icon={<Bot />}
      label="Bot"
      trailing={
        count > 0 && (
          <span
            aria-hidden
            className="min-w-5 rounded-full bg-warning/10 px-1.5 text-center text-xs font-semibold text-warning tabular-nums"
          >
            {count}
          </span>
        )
      }
      active={isActive}
      aria-current={isActive ? 'page' : undefined}
      aria-label={count > 0 ? `Bot, ${count} waiting for you` : 'Bot'}
      onClick={() => openDestination('bot')}
    />
  );
}
