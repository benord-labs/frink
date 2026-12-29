/** One of the owner's apps, as the phone lists it. */
export type MobileApp = {
  id: string;
  name: string;
  /** The path it opens on. */
  page: string;
  /** `stopped` also covers an app that waits for a yes at the computer. */
  state: 'running' | 'starting' | 'stopped';
  /** `appIcon` answers it. */
  hasIcon: boolean;
  /** The app's own address. The phone keeps each address's pages apart, as the computer does. */
  origin: string;
};
