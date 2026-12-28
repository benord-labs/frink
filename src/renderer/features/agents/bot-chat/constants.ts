/** The bot's message box: attach, the text and Send in one round row, with what is attached above. */
export const BOT_COMPOSER_CLASS =
  'flex-row flex-wrap items-end gap-1 rounded-[27px]! p-[9px] [&>*]:basis-full';
export const BOT_COMPOSER_TEXT_CLASS = 'order-2 min-w-0 flex-1! py-1.5';
/** On the toolbar and on the group in it, so their buttons join the row; the first is attach. */
export const BOT_COMPOSER_BUTTONS_CLASS =
  'contents [&_button]:size-9 [&_button]:rounded-full [&>*]:order-3 [&>input+button]:order-1';
export const BOT_COMPOSER_SEND_CLASS =
  'bg-(--bot-day)! text-(--bot-ink)! hover:brightness-95 dark:bg-(--bot)!';
