import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type ReactElement, useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { DownloadProgress } from '@/components/ui/download-progress';
import type { Talk } from '@/lib/brief/talk/use-talk';
import { downloadText, megabytes } from '@/lib/voice/download';
import type { TalkSetup as Setup } from '../../../../../shared/types/talk';
import { MainButton } from '../MainButton';

/** What Talk is, what it sends to Claude, and whatever it still needs. Must be agreed to once. */
export function TalkSetup({ talk, setup }: { talk: Talk; setup: Setup }): ReactElement {
  return (
    <div className="px-5 pt-5 pb-3">
      <h1 className="text-xl leading-snug font-semibold tracking-tight">Talk to Frink</h1>
      <p className="mt-1">Ask what needs you, answer your chats and start new ones, out loud.</p>
      <p className="mt-3 text-muted-foreground">
        Your voice stays on this computer. Your words, and what your chats say, go to Claude on your
        own login, including chats that use another AI.
        {setup.voice.kind === 'elevenlabs' &&
          ' What Frink says also goes to ElevenLabs, your chosen voice.'}
      </p>
      <div className="mt-4">
        <NextStep talk={talk} setup={setup} />
      </div>
    </div>
  );
}

/** The one thing standing in the way, or the button that starts. */
function NextStep({ talk, setup }: { talk: Talk; setup: Setup }): ReactElement {
  const { hearing, voice, hasLogin } = setup;
  if (!hasLogin && hearing.kind !== 'unsupported')
    return (
      <div className="flex items-center justify-between gap-4">
        <p>Talk needs a Claude login.</p>
        <MainButton autoFocus onClick={() => talk.open({ view: 'accounts' })}>
          Add one
        </MainButton>
      </div>
    );
  switch (hearing.kind) {
    case 'unsupported':
      return <p>{hearing.reason}</p>;
    case 'downloading':
      return (
        <div className="space-y-2 pb-1">
          <p>{downloadText(hearing)}. You can close this meanwhile.</p>
          <DownloadProgress label="Download" progress={hearing} />
        </div>
      );
    case 'missing':
    case 'failed':
      return (
        <div className="space-y-3">
          {hearing.kind === 'failed' && <p role="alert">{hearing.reason}</p>}
          <p>Frink needs a one-time download to hear you ({megabytes(hearing.size)}).</p>
          <WithVoice
            voice={voice}
            label="Download"
            isBusy={false}
            onNext={(withVoice) => {
              talk.downloadHearing();
              if (withVoice) talk.downloadVoice();
            }}
          />
        </div>
      );
    case 'ready':
      return (
        <WithVoice
          voice={voice}
          label="Start talking"
          isBusy={talk.isStarting}
          onNext={(withVoice) => {
            if (withVoice) talk.downloadVoice();
            talk.agree();
          }}
        />
      );
  }
}

/** Kept, since the question comes again after a download that can take minutes. */
const wantsVoiceAtom = atomWithStorage('talk:wantsVoice', true);

type WithVoiceProps = {
  voice: Setup['voice'];
  label: string;
  isBusy: boolean;
  onNext: (withVoice: boolean) => void;
};

/** The button that goes on, beside the choice to give Frink a voice when it has none. */
function WithVoice({ voice, label, isBusy, onNext }: WithVoiceProps): ReactElement {
  const id = useId();
  const [isWanted, setIsWanted] = useAtom(wantsVoiceAtom);
  const canAdd = voice.kind === 'missing' || voice.kind === 'failed';
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        {canAdd && (
          <label htmlFor={id} className="flex items-center gap-2">
            <Checkbox
              id={id}
              className="data-[state=checked]:border-foreground data-[state=checked]:bg-foreground data-[state=checked]:text-background"
              checked={isWanted}
              onCheckedChange={(checked) => setIsWanted(checked === true)}
            />
            Add a voice too ({megabytes(voice.size)})
          </label>
        )}
        <p className="text-muted-foreground">
          {voice.kind === 'failed' && voice.reason}
          {voice.kind === 'downloading' &&
            `The voice is still downloading: ${megabytes(voice.received)} of ${megabytes(voice.size)}`}
        </p>
      </div>
      <MainButton autoFocus disabled={isBusy} onClick={() => onNext(canAdd && isWanted)}>
        {label}
      </MainButton>
    </div>
  );
}
