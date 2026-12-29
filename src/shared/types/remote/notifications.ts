import { z } from 'zod';

export const pushTokenSchema = z
  .string()
  .max(200)
  .regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/);
export const liveActivityTokenSchema = z.string().regex(/^[0-9a-f]{64,400}$/);
export const notificationRegistrationSchema = z
  .object({
    token: pushTokenSchema.nullable().optional(),
    activityToken: liveActivityTokenSchema.nullable().optional(),
  })
  .strict();
/** The piece of the bot's background work it is about. */
const botItem = z.string().min(1).max(200).optional();
const completionNotificationSchema = z.object({
  type: z.literal('session-completed'),
  deviceId: z.string().min(1).max(200),
  chatId: z.string().min(1).max(200),
  subChatId: z.string().min(1).max(200),
  botItem,
});
/** @public The iOS category whose Allow and Deny buttons answer `permissionRequestId`. */
export const PERMISSION_ALERT_CATEGORY = 'permission';
/** A chat (or, without a chatId, a Queue task) is waiting on the user. */
const needsYouNotificationSchema = z.object({
  type: z.literal('needs-you'),
  deviceId: z.string().min(1).max(200),
  chatId: z.string().min(1).max(200).optional(),
  subChatId: z.string().min(1).max(200).optional(),
  /** The chat's only pending permission request, when the phone can answer it. */
  permissionRequestId: z.string().min(1).max(200).optional(),
  botItem,
});
/** @public Read by the mobile app. */
export const alertNotificationSchema = z.discriminatedUnion('type', [
  completionNotificationSchema,
  needsYouNotificationSchema,
]);
export type NotificationRegistration = z.infer<typeof notificationRegistrationSchema>;
/** @public Read by the mobile app. */
export type NotificationStatus = { enabled: boolean; error: string | null };
