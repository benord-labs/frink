import { requireOptionalNativeModule } from 'expo';

export type PageRequest = {
  id: number;
  method: string;
  /** Path and query, as the page wrote them. */
  path: string;
  headers: [string, string][];
};

/** A server on this phone that only the app's own web view can use. Each request it announces is
 * answered with `begin`, any number of `write`s, and `end`. */
export type AppServer = {
  /** Serves on the first free port, and says which; null when none is free, or when it was stopped
   * first. 0 lets the phone pick one. */
  start(secret: string, ports: number[]): Promise<number | null>;
  stop(): void;
  /** What a request carried. It is given out once. */
  body(id: number): Uint8Array;
  begin(id: number, status: number, headers: [string, string][]): void;
  write(id: number, data: Uint8Array): void;
  /** Without `complete`, the page sees that its answer was cut off. */
  end(id: number, complete: boolean): void;
  /** Deletes what the apps' pages saved on this phone, except in stores whose name begins with one of
   * `owners`. Never fails: what can't go yet goes the next time. */
  keepPages(owners: string[]): Promise<void>;
  addListener<Name extends keyof Events>(name: Name, listener: Events[Name]): { remove(): void };
};

type Events = {
  request: (request: PageRequest) => void;
  /** The page stopped waiting for an answer. */
  closed: (event: { id: number }) => void;
};

/** Null in the web preview, and in a build made before the module was added. */
export default requireOptionalNativeModule<AppServer>('AppServer');
