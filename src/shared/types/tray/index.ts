/** Where Frink opens from outside its window: a chat (scrolled to one of its messages when it names
 * one), the Work Queue for waits that are not one chat, the bot, "Where was I", the settings for
 * reading aloud, or the page where AI accounts are added. */
export type TrayTarget =
  | { chatId: string; subChatId?: string; messageId?: string }
  | { view: 'workqueue' | 'bot' | 'where-was-i' | 'voice-settings' | 'accounts' };
