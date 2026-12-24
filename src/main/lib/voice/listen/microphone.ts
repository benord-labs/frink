import type { SystemPreferences } from 'electron';

export type MicrophoneHost = {
  platform: string;
  /** An isolated copy, such as the QA app, hears a recording and never a real room. */
  isolated: boolean;
  permissions: () => Pick<SystemPreferences, 'askForMediaAccess' | 'getMediaAccessStatus'>;
  openExternal: (url: string) => Promise<void>;
};

const SETTINGS = new Map([
  ['darwin', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'],
  ['win32', 'ms-settings:privacy-microphone'],
]);

export function createMicrophone({
  platform,
  isolated,
  permissions,
  openExternal,
}: MicrophoneHost) {
  return {
    /** Whether Frink may use the microphone; macOS asks the person the first time. */
    async ask(): Promise<boolean> {
      if (isolated) return true;
      if (platform === 'darwin') return permissions().askForMediaAccess('microphone');
      // Linux keeps no such list; there, opening the microphone says what is wrong.
      return platform !== 'win32' || permissions().getMediaAccessStatus('microphone') !== 'denied';
    },
    async openSettings(): Promise<void> {
      const page = SETTINGS.get(platform);
      if (page) await openExternal(page);
    },
  };
}
