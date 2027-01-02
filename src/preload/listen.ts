import type { IpcRenderer, IpcRendererEvent } from 'electron';

/** Subscriptions to main-process channels; calling the function a subscription returns ends it. */
export function createListeners(ipc: Pick<IpcRenderer, 'on' | 'removeListener'>) {
  const on = <T>(channel: string, callback: (data: T) => void) => {
    const handler = (_event: IpcRendererEvent, data: T) => callback(data);
    ipc.on(channel, handler);
    return () => {
      ipc.removeListener(channel, handler);
    };
  };
  /** `on` for one fixed channel. */
  const listen =
    <T>(channel: string) =>
    (callback: (data: T) => void) =>
      on(channel, callback);
  return { on, listen };
}
