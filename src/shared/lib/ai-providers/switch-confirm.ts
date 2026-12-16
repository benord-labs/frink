import { aiProvider } from '.';

/** What a chat's move to another tool asks first, on the desktop and the phone alike: what the new
 *  tool will see, and that the conversation is shared with it. Null when the tool stays the same. */
export function providerSwitchConfirm(
  from: string | null | undefined,
  to: string | null | undefined,
) {
  const source = aiProvider(from);
  const target = aiProvider(to);
  if (!target || source?.id === target.id) return null;
  const earlier = source ? `${source.name}'s` : 'the earlier';
  return {
    title: `Switch this chat to ${target.name}?`,
    description: `${target.name} starts fresh from this chat's recent messages and its plan. It won't see ${earlier} thinking or full tool results, and this conversation is shared with ${target.name}.`,
    confirmLabel: `Switch to ${target.name}`,
  };
}
