import type { ReactElement } from 'react';
import { useLocalVoice } from '@/lib/voice/use-local-voice';
import { DownloadRow } from '../DownloadRow';

export function LocalVoice(): ReactElement {
  return <DownloadRow name="Natural voice" {...useLocalVoice()} />;
}
