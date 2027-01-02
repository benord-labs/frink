import { stateWords } from '../../../shared/lib/noticed';
import type { WatchState } from '../../../shared/types/noticed';
import { buildSignMenu, type SignActions, type SignLine } from './menu';

export type MenuBar = {
  show: (sign: { isReading: boolean; tip: string; menu: SignLine[] }) => void;
  hide: () => void;
};

/** The sign that it is on, there for as long as it is, paused too. */
export function createSign(menuBar: MenuBar, actions: SignActions): (state: WatchState) => void {
  return (state) => {
    if (state.is === 'off') return menuBar.hide();
    menuBar.show({
      isReading: state.is === 'on',
      tip: `Where was I: ${stateWords(state)}`,
      menu: buildSignMenu(state, actions),
    });
  };
}
