import type { MobileChatDetail, MobilePermission } from '@frink/shared/types/remote/mobile';

type Chat = Pick<MobileChatDetail, 'messages' | 'permissions'>;

/** What the sub-agents this chat asked wait for, out of `open`, which holds every chat's. */
export function agentPermissions(
  { messages, permissions }: Chat,
  open: MobilePermission[],
): MobilePermission[] {
  const titles = new Map(
    messages.flatMap(({ parts = [] }) =>
      parts.flatMap((part) =>
        part.type === 'tool' && part.agent ? [[part.agent.chatId, part.agent.title] as const] : [],
      ),
    ),
  );
  const own = new Set(permissions.map(({ requestId }) => requestId));
  return open.flatMap((permission) => {
    const title = titles.get(permission.chatId);
    if (title === undefined || own.has(permission.requestId)) return [];
    // An older computer does not say that a sub-agent asks, but its card here does.
    return [{ ...permission, subAgentTitle: permission.subAgentTitle ?? title }];
  });
}
