import { FORGETS, PAUSES, stateWords, waitsForOwner } from '../../../shared/lib/noticed';
import type { WatchState } from '../../../shared/types/noticed';

export type SignActions = {
  open: () => void;
  turnOn: () => void;
  turnOff: () => void;
  pause: (length: number | null) => void;
  /** Null: everything. */
  forget: (length: number | null) => void;
};

type Choice = { label: string; click: () => void };
export type SignLine =
  | Choice
  | { label: string; submenu: Choice[] }
  | { label: string; enabled: false }
  | { type: 'separator' };

/** The menu of the sign that it is on. */
export function buildSignMenu(state: WatchState, actions: SignActions): SignLine[] {
  const goesOn: SignLine = waitsForOwner(state)
    ? { label: 'Turn on again', click: actions.turnOn }
    : {
        label: 'Pause',
        submenu: PAUSES.map(({ label, length }) => ({
          label,
          click: () => actions.pause(length),
        })),
      };
  return [
    { label: stateWords(state), enabled: false },
    { type: 'separator' },
    { label: 'Where was I', click: actions.open },
    goesOn,
    {
      label: 'Forget',
      submenu: FORGETS.map(({ label, length }) => ({ label, click: () => actions.forget(length) })),
    },
    { type: 'separator' },
    { label: 'Turn off', click: actions.turnOff },
  ];
}
