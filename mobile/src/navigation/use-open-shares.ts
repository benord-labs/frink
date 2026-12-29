import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useEffect, useRef } from 'react';
import { knownBotProfile } from '@frink/shared/types/bot';
import { useConnection } from '../lib/connection';
import { useOverview } from '../lib/overview';
import { useWaitingShares } from '../lib/share';
import { tell } from '../ui/tell';
import { chatForShares, shareActions } from './open-share';
import type { AppRoutes } from './routes';

/** Long enough for a chat this phone already holds to take the share without its computer. */
const GRACE_MS = 1_500;

/** Opens the chat for each new share, once the computer has said whether it has the bot. */
export function useOpenShares(navigation: NavigationContainerRefWithCurrent<AppRoutes>) {
  const newest = useWaitingShares().at(-1)?.id;
  const { data, error } = useOverview();
  const { request } = useConnection();
  const opened = useRef<string | undefined>(undefined);
  const known = !!data;
  useEffect(() => {
    if (!newest || !data || opened.current === newest) return;
    opened.current = newest;
    chatForShares(data.bot, () => request({ type: 'botHome' })).then(
      (chat) => {
        if (!navigation.isReady()) return;
        for (const action of shareActions(navigation.getRootState(), chat))
          navigation.dispatch(action);
      },
      () => {
        const name = data.bot ? knownBotProfile(data.bot.profile).name : 'Frink';
        tell(`Couldn’t reach ${name}`, 'What you shared is kept. Open the chat to try again.');
      },
    );
  }, [newest, known]);
  const unreachable = !!error;
  useEffect(() => {
    if (!newest || !unreachable) return;
    const timer = setTimeout(
      () =>
        tell(
          'Can’t reach your computer',
          'What you shared is kept. It goes in the chat once you’re connected.',
        ),
      GRACE_MS,
    );
    return () => clearTimeout(timer);
  }, [newest, unreachable]);
}
