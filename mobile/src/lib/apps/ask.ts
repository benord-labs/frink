import {
  APP_PATH,
  appRefusalSchema,
  appResponseHeadSchema,
  packHead,
  unpackHead,
  type AppRequestHead,
  type AppResponseHead,
} from '@frink/shared/lib/mobile-app-link';
import type { Connection } from '../api';
import { relayRequest } from '../relay/client';
import { ApiError, LinkLost, unreachable } from '../relay/error';

/** How long the computer may be silent. It gives an app a minute, so its own answer comes first. */
const QUIET_MS = 75_000;

export type AppAnswer = {
  onHead: (head: AppResponseHead) => void;
  onBody: (bytes: Uint8Array) => void;
};
export type AskApp = (
  head: AppRequestHead,
  body: Uint8Array,
  answer: AppAnswer,
  signal: AbortSignal,
) => Promise<void>;

function refusal({ status, body }: { status: number; body: Uint8Array }): ApiError {
  try {
    const { error } = appRefusalSchema.parse(JSON.parse(new TextDecoder().decode(body)));
    return new ApiError(error, status);
  } catch {
    // Not from Frink's own code, so there is nothing to read out.
    return unreachable();
  }
}

/** Sends one request to an app on `connection`'s computer, and passes its answer on as it comes. */
export function askApp(connection: Connection): AskApp {
  return async (head, body, { onHead, onBody }, signal) => {
    let started = false;
    let isFeed = false;
    const onPart = (bytes: Uint8Array) => {
      if (started) {
        onBody(bytes);
        return isFeed;
      }
      const first = unpackHead(bytes);
      const answered = appResponseHeadSchema.parse(first.head);
      isFeed = answered.headers.some(
        ([name, value]) => name === 'content-type' && /^text\/event-stream/i.test(value),
      );
      onHead(answered);
      started = true;
      if (first.body.length > 0) onBody(first.body);
      return isFeed;
    };
    const send = () =>
      relayRequest(
        connection,
        APP_PATH,
        { Authorization: `Bearer ${connection.token}` },
        packHead(head, body),
        signal,
        QUIET_MS,
        onPart,
      );
    const answer = await send().catch((error) => {
      // Only a read is safe to ask again, and only while the page has seen none of the answer.
      const again = error instanceof LinkLost && !started && /^(GET|HEAD)$/.test(head.method);
      if (!again) throw error;
      return send();
    });
    if (!started) throw refusal(answer);
  };
}
