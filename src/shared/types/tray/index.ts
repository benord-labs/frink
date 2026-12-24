/** Where a menu bar row leads when clicked: a chat (scrolled to one of its messages when it names
 * one), or the Work Queue for waits that are not one chat. */
export type TrayTarget =
  | { chatId: string; subChatId?: string; messageId?: string }
  | { view: 'workqueue' };
