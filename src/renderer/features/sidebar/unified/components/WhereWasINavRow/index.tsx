import { useAtomValue, useSetAtom } from 'jotai';
import { Eye, EyeOff } from 'lucide-react';
import type { ReactElement } from 'react';
import { SidebarNavRow } from '../../../components/SidebarNavRow';
import { waitsForOwner } from '../../../../../../shared/lib/noticed';
import type { WatchState } from '../../../../../../shared/types/noticed';
import { activeOverlayAtom, openDestinationAtom } from '@/lib/atoms';
import { useNoticedSwitch } from '@/lib/noticed/use-noticed';

/** A locked Mac is still "On": it goes on by itself, and only "Stopped" waits for the owner. */
function wordsFor(state: WatchState): string | null {
  if (state.is === 'off') return null;
  if (state.is === 'paused') return 'Paused';
  return waitsForOwner(state) ? 'Stopped' : 'On';
}

/** The way to "Where was I", which says all the time whether it is on. Not there at all in a Frink
 * that has nothing to notice with. */
export function WhereWasINavRow(): ReactElement | null {
  const known = useNoticedSwitch();
  const isActive = useAtomValue(activeOverlayAtom) === 'where-was-i';
  const open = useSetAtom(openDestinationAtom);
  if (!known) return null;
  const words = wordsFor(known.state);
  return (
    <SidebarNavRow
      icon={known.state.is === 'on' ? <Eye /> : <EyeOff />}
      label="Where was I"
      trailing={words && <span className="text-xs text-foreground">{words}</span>}
      active={isActive}
      aria-current={isActive ? 'page' : undefined}
      onClick={() => open('where-was-i')}
    />
  );
}
