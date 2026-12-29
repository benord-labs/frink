import { getRandomBytes } from 'expo-crypto';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import AppServer from '../../../modules/app-server';
import { requestMobile } from '../api';
import { useConnection } from '../connection';
import { askApp } from './ask';
import { createAppLink, type Problem } from './link';
import { createServing } from './serve';

/** Serves an app of the computer's to this phone's own web view for as long as it is on screen. `url`
 * opens it; `problem` is why the last request got no answer, until one does. */
export function useAppServer({ id, origin, page }: MobileApp) {
  const { connection } = useConnection();
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  useEffect(() => {
    if (!AppServer || !connection) return;
    const server = AppServer;
    const serve = createServing(server, { id, origin, page }, getRandomBytes);
    /** Goes up with each start and stop, so a start that is over by then says nothing. */
    let turn = 0;
    let away = false;
    const link = createAppLink({ id, origin }, server, askApp(connection), {
      answered: () => setProblem(null),
      failed: setProblem,
    });
    const start = async () => {
      const mine = ++turn;
      const opens = await serve(() => mine === turn).catch(() => null);
      if (mine !== turn) return;
      if (opens) return setUrl(opens);
      setProblem({ message: 'This iPhone couldn’t open the app.' });
      // The computer reports it. An older one refuses this, and one out of reach never gets it.
      requestMobile(connection, { type: 'appUnopened' }).catch(() => {});
    };
    const stop = () => {
      turn++;
      link.stop();
      server.stop();
    };
    const listeners = [
      server.addListener('request', link.receive),
      server.addListener('closed', (event) => link.drop(event.id)),
      // iOS takes the port away from an app in the background, so it is given back and taken again.
      AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          away = true;
          stop();
        } else if (state === 'active' && away) {
          away = false;
          void start();
        }
      }),
    ];
    void start();
    return () => {
      for (const listener of listeners) listener.remove();
      stop();
    };
  }, [connection, id, origin, page]);
  return { url, problem };
}
