import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import type { BotProfile } from '../../../../shared/types/bot';
import { BOT_NEEDS_DOT_CLASS } from '@/lib/bot/bot-colours';
import { cn } from '@/lib/utils';
import { BotCharacter, type BotMood } from '../BotCharacter';

const STATE_WORDS: Record<BotMood, string> = {
  idle: '',
  working: ', working',
  needs_you: '',
  done: '',
  asleep: ', asleep',
};

type Props = {
  profile: BotProfile;
  mood: BotMood;
  /** Something waits for the person, also while it sleeps. */
  needsYou?: boolean;
  /** It said or did something since its chat was last open. */
  hasNews?: boolean;
  /** Its chat is the one on screen. */
  isActive: boolean;
  onClick: () => void;
};

/** The bot's row under New Chat: its face, its name, and a dot: amber when it needs the person, blue
 * when there is something new. */
export function BotSidebarRow({
  profile,
  mood,
  needsYou = false,
  hasNews = false,
  isActive,
  onClick,
}: Props): ReactElement {
  const isNews = hasNews && !needsYou && !isActive;
  return (
    <Button
      variant="ghost"
      size="auto"
      aria-current={isActive ? 'page' : undefined}
      aria-label={`${profile.name}${STATE_WORDS[mood]}${needsYou ? ', needs you' : ''}${isNews ? ', something new' : ''}`}
      className={cn(
        'h-9 w-full justify-start gap-1 rounded-[10px] py-0 pr-2.5 pl-[3px] text-left text-sm leading-normal font-medium tracking-normal text-foreground',
        isActive && 'bg-foreground/9 hover:bg-foreground/9',
      )}
      onClick={onClick}
    >
      <BotCharacter look={profile} mood={mood} size={26} />
      <span className="min-w-0 flex-1 truncate">{profile.name}</span>
      <span
        aria-hidden
        className={cn(
          'size-2 rounded-full transition-transform duration-250 motion-reduce:transition-none',
          isNews ? 'bg-primary' : BOT_NEEDS_DOT_CLASS,
          !needsYou && !isNews && 'scale-0',
        )}
      />
    </Button>
  );
}
