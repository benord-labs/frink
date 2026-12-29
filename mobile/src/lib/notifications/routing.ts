import { alertNotificationSchema } from '@frink/shared/types/remote/notifications';

/**
 * Which paired computer a tapped alert came from, and where it opens there: its chat, or the
 * Queue for a chat-less task. Alerts for a computer this iPhone no longer has are ignored.
 */
export function alertedComputer(data: unknown, deviceIds: readonly string[]) {
  const parsed = alertNotificationSchema.safeParse(data);
  if (!parsed.success || !deviceIds.includes(parsed.data.deviceId)) return null;
  const { deviceId, chatId, subChatId, botItem } = parsed.data;
  const target = chatId
    ? { id: chatId, ...(subChatId && { subChatId }), ...(botItem && { botItem }) }
    : ('queue' as const);
  // The one permission request its Allow and Deny buttons may answer.
  const requestId = parsed.data.type === 'needs-you' ? parsed.data.permissionRequestId : undefined;
  return { deviceId, target, requestId };
}
export type AlertedComputer = NonNullable<ReturnType<typeof alertedComputer>>;
