import type { AppRequestHead } from '@frink/shared/lib/mobile-app-link';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import type { AppServer, PageRequest } from '../../../modules/app-server';
import { ApiError } from '../relay/error';
import type { AskApp } from './ask';

/** Of the eight requests a phone may have open, the rest stay free for Frink's own. */
const MAX_AT_ONCE = 5;

/** Why a request got no answer from the app; `message` is null when the computer is out of reach. */
export type Problem = { message: string | null };

type Listener = {
  answered(): void;
  failed(problem: Problem): void;
};

function problemOf(error: ApiError | null): Problem {
  const refused = error !== null && error.status !== 0 && error.status !== 401;
  return { message: refused ? error.message : null };
}

/** Answers what the web view asks this phone's server with what the app on the computer says. */
export function createAppLink(
  app: Pick<MobileApp, 'id' | 'origin'>,
  server: Pick<AppServer, 'body' | 'begin' | 'write' | 'end'>,
  ask: AskApp,
  listener: Listener,
) {
  const waiting: PageRequest[] = [];
  const asking = new Map<number, AbortController>();

  const next = () => {
    while (asking.size < MAX_AT_ONCE && waiting.length > 0) void answer(waiting.shift()!);
  };

  async function answer({ id, method, path, headers }: PageRequest) {
    const controller = new AbortController();
    asking.set(id, controller);
    let started = false;
    try {
      await ask(
        // SAFETY: the computer checks the method again and refuses one it doesn't know.
        { ...app, method: method as AppRequestHead['method'], path, headers },
        server.body(id),
        {
          onHead: (head) => {
            started = true;
            server.begin(id, head.status, head.headers);
            listener.answered();
          },
          onBody: (bytes) => server.write(id, bytes),
        },
        controller.signal,
      );
      server.end(id, true);
    } catch (error) {
      if (controller.signal.aborted) return;
      const isPage = headers.some(
        ([name, value]) => name === 'sec-fetch-dest' && value === 'document',
      );
      // "No content" keeps the page on screen, with whatever was typed into it.
      if (!started) server.begin(id, isPage ? 204 : 503, []);
      server.end(id, !started);
      listener.failed(problemOf(error instanceof ApiError ? error : null));
    } finally {
      asking.delete(id);
      next();
    }
  }

  return {
    receive(request: PageRequest) {
      waiting.push(request);
      next();
    },
    /** The page stopped waiting for this one. */
    drop(id: number) {
      const place = waiting.findIndex((request) => request.id === id);
      if (place >= 0) waiting.splice(place, 1);
      asking.get(id)?.abort();
    },
    stop() {
      waiting.length = 0;
      for (const controller of asking.values()) controller.abort();
    },
  };
}
