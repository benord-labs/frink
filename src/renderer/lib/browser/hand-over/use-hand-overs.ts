import { useState } from 'react';
import type { HandOver } from '../../../../shared/types/hand-over';
import { trpc } from '../../trpc';

/** The pages that are the owner's turn now, in any chat. */
export function useHandOvers(): HandOver[] {
  const [turns, setTurns] = useState<HandOver[]>([]);
  trpc.handOvers.all.useSubscription(undefined, { onData: setTurns });
  return turns;
}
