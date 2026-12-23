/** Where Frink opens from outside its window: a chat, the Work Queue for waits that are not one chat,
 * or the page where AI accounts are added. */
export type TrayTarget =
  | { chatId: string; subChatId?: string }
  | { view: 'workqueue' | 'accounts' };
