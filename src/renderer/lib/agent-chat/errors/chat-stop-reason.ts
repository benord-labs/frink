/** Why a chat stopped, in one plain sentence that stays in the chat after the pop-up has gone. */

/** Keyed by the error category main puts on a failed turn. */
const REASON_BY_CATEGORY = new Map([
  ['MESSAGE_NOT_DELIVERED', "This message didn't reach the agent."],
  ['MESSAGE_TIMEOUT', "This message didn't reach the agent."],
  ['SOCKET_NOT_CONNECTED', "This message didn't reach the agent."],
  ['NETWORK_ERROR', "Frink couldn't reach the internet."],
  ['OVERLOADED_SDK', 'The AI service was too busy to answer.'],
  ['RATE_LIMIT_SDK', 'The usage limit was reached.'],
  ['CURSOR_SIGNED_OUT', "Cursor isn't signed in."],
]);

export function chatStopReason({
  category,
  canContinue,
  isLoginRemoved,
}: {
  category: string;
  /** Part of a reply came, and the chat can carry on from it. */
  canContinue: boolean;
  isLoginRemoved: boolean;
}): string {
  if (isLoginRemoved) return "This chat's login was removed. It needs another one to go on.";
  const reason = REASON_BY_CATEGORY.get(category);
  if (canContinue) return `${reason ?? 'The reply stopped early.'} What's above is kept.`;
  // Most crashes arrive without a category that says more.
  return reason ?? 'The agent stopped before it could answer.';
}
