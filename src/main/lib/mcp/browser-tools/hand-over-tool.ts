import log from 'electron-log';
import type { z } from 'zod';
import type { HandOverKind } from '../../../../shared/types/hand-over';
import { isLoopbackHost } from '../../../../shared/lib/browser/origin';
import {
  dropAsker,
  type Ended,
  isOwnersTurn,
  joinTurn,
  startTurn,
  takeEnd,
  type TurnEnd,
  untilOver,
} from '../../browser/hand-over';
import { hasPageCode, resumeAfterTurn } from '../../browser/logins';
import { type McpToolResult, toolResult } from '../tool-result';
import { announce, askedBy, LOGIN_TIMING, refusal } from './login-tool';
import {
  type BrowserToolContext,
  type BrowserToolDeps,
  failure,
  isResult,
  openPageEnv,
  OWNERS_TURN,
  type PageEnv,
} from './runtime';
import type { browserHandOverInputSchema } from './owner-schemas';

const HAND_OVER_SAID: Readonly<Record<TurnEnd, string>> = {
  done: 'The user says they are done with the page, and you can see it again. Take a snapshot to see where it stands before you go on. Do not fill in again what they typed, and never pay or send it a second time.',
  declined:
    'The user does not want to do that now. Do not ask for it again unless they tell you to.',
  closed: 'The user closed the page. Ask them in the chat whether to go on.',
};
const WAITING =
  'Frink asked the user to go to the page, and they are not done yet. End your turn now with one line on what they have to do there. Frink starts you again once they are done. Never ask for these details in the chat.';
const RAN_SCRIPT =
  'You ran a script in this page, and it could still read what the user types. Load the page again, fill it in with browser_act and no script, then call browser_hand_over again.';

const ANNOUNCED: Readonly<Record<HandOverKind, string>> = {
  payment: 'Your turn to pay on',
  details: 'Your turn to fill in',
  sign_in: 'Your turn to sign in to',
};

/** Why the owner gets no turn on this page. */
function whyNot(env: PageEnv): string | null {
  if (env.ctx.isFlowDrivenTurn) return 'A Flow cannot hand a page to the user.';
  return refusal(env) ?? (hasPageCode(env.page) ? RAN_SCRIPT : null);
}

/** Gives the owner the page for what no agent may see, and locks the chat's agents out meanwhile. */
export async function browserHandOver(
  input: z.output<typeof browserHandOverInputSchema>,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const { chatId, subChatId } = ctx;
  if (!isOwnersTurn(chatId)) {
    // They were done just after this agent stopped waiting. Any other end is of an earlier turn.
    if (takeEnd(subChatId) === 'done') return toolResult(HAND_OVER_SAID.done);
    const env = await openPageEnv(ctx, deps, input.pageId);
    if (isResult(env)) return env;
    const refused = whyNot(env);
    // Another agent of this chat can have got the turn while this one waited for its page.
    if (refused || !env.origin || isOwnersTurn(chatId)) return failure(refused ?? OWNERS_TURN);
    const { host, hostname } = new URL(env.origin);
    const info = {
      chatId,
      kind: input.for,
      askedBy: askedBy(ctx),
      host,
      isLocal: isLoopbackHost(hostname),
    };
    const onEnd = (ended: Ended) =>
      void resumeAfterTurn({ chatId, subChatId }, ended, HAND_OVER_SAID[ended.how]).catch((error) =>
        log.warn('[hand-over] could not go on', error),
      );
    startTurn({ info, subChatId, session: env.session, page: env.page, onEnd });
    announce({ askedBy: info.askedBy, body: `${ANNOUNCED[input.for]} ${host}` }, chatId);
  } else if (!joinTurn(chatId, subChatId)) {
    return failure(OWNERS_TURN);
  }
  await untilOver(chatId, LOGIN_TIMING.waitMs, ctx.abortSignal);
  if (ctx.abortSignal?.aborted) dropAsker(chatId, subChatId);
  ctx.abortSignal?.throwIfAborted();
  const how = takeEnd(subChatId);
  return how ? toolResult(HAND_OVER_SAID[how], how !== 'done') : toolResult(WAITING);
}
