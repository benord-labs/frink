/** Monaco's WebKit clipboard workaround hands ClipboardItem a promise on every click and cancels it on
 * the next; browsers consume that promise, happy-dom never reads it, so each cancel rejected unhandled. */
export function consumePromisedClipboardItems(scope: {
  ClipboardItem?: typeof ClipboardItem;
}): void {
  const Base = scope.ClipboardItem;
  if (!Base) return;
  scope.ClipboardItem = class extends Base {
    constructor(...args: ConstructorParameters<typeof ClipboardItem>) {
      for (const item of Object.values(args[0])) {
        if (item instanceof Promise) item.catch(() => {});
      }
      super(...args);
    }
  };
}
