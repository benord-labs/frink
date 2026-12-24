import { Button } from '@benord-labs/frink-primitives';
import { Pause, Play, Square } from 'lucide-react';
import type { MouseEvent, ReactElement } from 'react';
import type { RecapState } from '@/lib/brief/recap/use-recap';

type RecapControlsProps = { recap: RecapState };
type RecapNotesProps = RecapControlsProps & { onOpenVoiceSettings: () => void };

/** Runs a press and keeps focus on its button, which the panel would move to the answer box. */
const press = (run: () => void) => (event: MouseEvent) => {
  event.stopPropagation();
  run();
};

/** Asks for a catch-up, or reads the one on show aloud. */
export function RecapControls({ recap }: RecapControlsProps): ReactElement {
  const { isReading, isLoading, isPaused, isWriting } = recap;
  const isHeard = isReading && !isLoading && !isPaused;
  return (
    <div className="flex shrink-0 items-center gap-1">
      {recap.canCatchUp && (
        <Button variant="ghost" className="px-2" onClick={press(recap.catchUp)}>
          Catch me up
        </Button>
      )}
      {isWriting && <span className="px-2 text-sm text-muted-foreground">Catching up</span>}
      {recap.recap && (isReading || !isWriting) && (
        <Button
          variant="ghost"
          className="gap-1.5 px-2"
          // Not `disabled`, which would drop the keyboard's focus while the voice loads.
          aria-disabled={isLoading}
          onClick={press(isReading ? recap.togglePause : recap.play)}
        >
          {isHeard ? (
            <Pause className="size-4" aria-hidden />
          ) : (
            <Play className="size-4" aria-hidden />
          )}
          {isLoading ? 'Getting ready' : isHeard ? 'Pause' : 'Play'}
        </Button>
      )}
      {isReading && (
        <Button variant="ghost" iconOnly aria-label="Stop reading" onClick={press(recap.stop)}>
          <Square className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** What came of asking, under the headline, and a word for screen readers once it is ready. */
export function RecapNotes({ recap, onOpenVoiceSettings }: RecapNotesProps): ReactElement {
  const isReady = recap.recap !== null && !recap.isWriting;
  return (
    <>
      {recap.failure && (
        <div className="flex items-center gap-2 pr-3 pb-2 pl-5">
          <p role="alert" className="min-w-0 flex-1">
            {recap.failure}
          </p>
          {recap.isVoiceFailure && (
            <Button variant="ghost" className="shrink-0 px-2" onClick={onOpenVoiceSettings}>
              Voice settings
            </Button>
          )}
        </div>
      )}
      <p role="status" className={recap.note ? 'px-5 pb-2 text-muted-foreground' : 'sr-only'}>
        {recap.note ?? (isReady && 'Your catch-up is ready.')}
      </p>
    </>
  );
}
