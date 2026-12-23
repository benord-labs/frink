import type { ReactElement } from 'react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { useDictationDownload } from '@/lib/voice/dictation/use-dictation-download';
import { DownloadRow } from '../DownloadRow';

/** Talking instead of typing: what it does with what you say, and its download. */
export function Dictation(): ReactElement {
  const download = useDictationDownload();
  return (
    <SettingsSection
      title="Dictation"
      description="Press the microphone in a chat and talk. What you say stays on this computer and is never saved. Works in 25 European languages. Talk uses this too."
    >
      <SettingsCard>
        <DownloadRow name="Dictation" {...download} />
      </SettingsCard>
    </SettingsSection>
  );
}
