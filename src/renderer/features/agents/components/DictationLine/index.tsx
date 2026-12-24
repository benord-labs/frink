import { Button } from '@benord-labs/frink-primitives';
import { Mic, X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { trpc } from '../../../../lib/trpc';
import { isMacOS } from '../../../../lib/utils/platform';
import {
  type DictationProblem,
  endDictation,
  useDictatedText,
  useDictation,
  useEndDictationOnLeave,
  useMicrophoneLevel,
} from '../../../../lib/voice/dictation/dictation';
import { useDictationDownload } from '../../../../lib/voice/dictation/use-dictation-download';
import { downloadPercent, downloadText, megabytes } from '../../../../lib/voice/download';

const TEXT_BUTTON = 'h-6 shrink-0 rounded-md px-2 text-xs font-normal';

/** Long text keeps a readable width: its buttons go below it in a narrow pane. */
const LONG_TEXT = 'min-w-0 grow basis-64 leading-relaxed';

const LISTENING = {
  opening: 'Getting ready. You can start talking.',
  listening: 'Listening. Esc to stop.',
  finishing: 'Writing down the last words.',
};

/** How far each bar follows the voice, so that together they read as one. */
const BARS = [0.45, 0.8, 1, 0.7, 0.4];

/** Shows that the microphone hears something. */
function VoiceLevel(): ReactElement {
  const level = useMicrophoneLevel();
  return (
    <span aria-hidden className="flex w-4 shrink-0 items-center justify-center">
      <span className="flex h-3 items-center gap-0.5 motion-reduce:hidden">
        {BARS.map((share) => (
          <span
            key={share}
            className="h-full w-0.5 rounded-full bg-foreground/60 transition-transform duration-100 ease-out"
            style={{ transform: `scaleY(${Math.max(0.17, level * share)})` }}
          />
        ))}
      </span>
      <Mic className="hidden h-3.5 w-3.5 motion-reduce:block" />
    </span>
  );
}

function Dismiss({ composer, label }: { composer: string; label: string }): ReactElement {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => endDictation(composer)}
      aria-label={label}
      title={label}
      className="h-6 w-6 shrink-0 rounded-md hover:text-foreground"
    >
      <X className="h-3.5 w-3.5" />
    </Button>
  );
}

/** The one download dictation needs, from the offer to "ready". */
function DownloadOffer({ composer }: { composer: string }): ReactElement | null {
  const { state, busy, download, cancel } = useDictationDownload();
  if (!state || state.kind === 'unsupported') return null;
  if (state.kind === 'ready')
    return (
      <>
        <p role="status" className="min-w-0 flex-1">
          Ready. Press the microphone and talk.
        </p>
        <Dismiss composer={composer} label="Dismiss" />
      </>
    );
  if (state.kind === 'downloading')
    return (
      <>
        <p
          role="progressbar"
          aria-label="Dictation download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={downloadPercent(state)}
          className="min-w-0 flex-1 tabular-nums"
        >
          {downloadText(state)}
        </p>
        <Button variant="ghost" size="sm" className={TEXT_BUTTON} disabled={busy} onClick={cancel}>
          Cancel
        </Button>
      </>
    );
  const failed = state.kind === 'failed';
  return (
    <>
      <p role={failed ? 'alert' : 'status'} className={LONG_TEXT}>
        {failed
          ? state.reason
          : `Talk instead of typing. Frink writes down what you say, on this computer, for free. It understands 25 European languages and needs one download of ${megabytes(state.size)}.`}
      </p>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className={TEXT_BUTTON}
          onClick={() => endDictation(composer)}
        >
          Not now
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className={TEXT_BUTTON}
          disabled={busy}
          onClick={download}
        >
          {failed ? 'Try again' : 'Download'}
        </Button>
      </span>
    </>
  );
}

function Problem({
  composer,
  problem: { text, blocked },
}: {
  composer: string;
  problem: DictationProblem;
}): ReactElement {
  const openSettings = trpc.listening.openMicrophoneSettings.useMutation();
  return (
    <>
      <p role="alert" className={LONG_TEXT}>
        {text}
      </p>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {blocked && (
          <Button
            variant="secondary"
            size="sm"
            className={TEXT_BUTTON}
            onClick={() => openSettings.mutate()}
          >
            {isMacOS() ? 'Open System Settings' : 'Open Settings'}
          </Button>
        )}
        <Dismiss composer={composer} label="Dismiss" />
      </span>
    </>
  );
}

function Line({ composer }: { composer: string }): ReactElement | null {
  const dictation = useDictation(composer);
  if (!dictation || dictation.status === 'starting') return null;
  let content: ReactNode;
  if (dictation.status === 'download') content = <DownloadOffer composer={composer} />;
  else if (dictation.status === 'problem')
    content = <Problem composer={composer} problem={dictation.problem} />;
  else
    content = (
      <>
        <VoiceLevel />
        <p role="status" className="min-w-0 flex-1">
          {LISTENING[dictation.status]}
        </p>
      </>
    );
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 px-0.5 text-xs text-muted-foreground">
      {content}
    </div>
  );
}

/** One quiet line under the text box while it is dictated into, or why it cannot be. */
export function DictationLine({ composer }: { composer: string }): ReactElement {
  const dictated = useDictatedText(composer);
  useEndDictationOnLeave(composer);
  return (
    <>
      <Line composer={composer} />
      <p aria-live="polite" className="sr-only">
        {dictated}
      </p>
    </>
  );
}
