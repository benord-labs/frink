import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import type { BotProfile } from '../../../../shared/types/bot';
import { cn } from '@/lib/utils';
import { BotCharacter, type BotMood } from '../BotCharacter';

const CHEER_MS = 1700;

type Props = {
  profile: BotProfile;
  mood: BotMood;
  size: number;
  /** Told of a poke too, for example to wake it. */
  onPoke?: () => void;
  className?: string;
};

/** The big one. It smiles when poked, and when it gets a new look or name. */
export function BotPoke({ profile, mood, size, onPoke, className }: Props): ReactElement {
  const { name, body, colour, hat } = profile;
  const [isCheering, setIsCheering] = useState(false);
  const timer = useRef(0);
  const isBusy = mood === 'working' || mood === 'needs_you';

  const cheer = (): void => {
    window.clearTimeout(timer.current);
    setIsCheering(true);
    timer.current = window.setTimeout(setIsCheering, CHEER_MS, false);
  };

  const worn = [name, body, colour, hat].join();
  const lastWorn = useRef(worn);
  useEffect(() => {
    if (lastWorn.current === worn) return;
    lastWorn.current = worn;
    cheer();
  }, [worn]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <Button
      variant="ghost"
      size="auto"
      aria-label={`Say hi to ${name}`}
      className={cn('rounded-full p-0 hover:bg-transparent', className)}
      onClick={() => {
        cheer();
        onPoke?.();
      }}
    >
      <BotCharacter look={profile} mood={isCheering && !isBusy ? 'done' : mood} size={size} />
    </Button>
  );
}
