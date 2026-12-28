import type { ReactElement } from 'react';
import { DownloadProgress } from '@/components/ui/download-progress';
import { useSettingsNavigation } from '@/hooks/useSettingsNavigation';
import { useLocalVoice } from '@/lib/voice/use-local-voice';
import { BotChip } from '../../chat/BotChip';

/** Its own voice, one press away. */
export function BotVoice(): ReactElement | null {
  const { state, busy, download, cancel } = useLocalVoice();
  const { openSettingsTab } = useSettingsNavigation();
  if (!state) return null;
  const choose = { label: 'Pick another voice', run: () => openSettingsTab('voice') };
  const { line, action } = {
    missing: { line: 'Shall I learn to talk?', action: { label: 'Yes', run: download } },
    failed: { line: 'That didn’t work.', action: { label: 'Try again', run: download } },
    downloading: { line: 'Warming up…', action: { label: 'Cancel', run: cancel } },
    ready: { line: 'I can talk.', action: choose },
    unsupported: { line: 'My own voice doesn’t run on this computer.', action: choose },
  }[state.kind];
  return (
    <div className="flex flex-col items-center gap-4 pt-6 text-center">
      <p role="status" className="text-[15px] leading-6 text-foreground">
        {line}
      </p>
      {state.kind === 'downloading' && (
        <div className="w-full max-w-[240px]">
          <DownloadProgress label="Voice download" progress={state} />
        </div>
      )}
      <BotChip isFirst disabled={busy} onClick={() => action.run()}>
        {action.label}
      </BotChip>
    </div>
  );
}
