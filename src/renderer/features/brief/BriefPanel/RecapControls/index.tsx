import { Button } from '@benord-labs/frink-primitives';
import type { MouseEvent, ReactElement } from 'react';
import type { RecapState } from '@/lib/brief/recap/use-recap';

type RecapControlsProps = { recap: RecapState };

/** Runs a press and keeps focus on its button, which the panel would move to the answer box. */
const press = (run: () => void) => (event: MouseEvent) => {
  event.stopPropagation();
  run();
};

/** Asks for a catch-up. */
export function RecapControls({ recap }: RecapControlsProps): ReactElement {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {recap.canCatchUp && (
        <Button variant="ghost" className="px-2" onClick={press(recap.catchUp)}>
          Catch me up
        </Button>
      )}
      {recap.isWriting && <span className="px-2 text-sm text-muted-foreground">Catching up</span>}
    </div>
  );
}

/** What came of asking, under the headline, and a word for screen readers once it is ready. */
export function RecapNotes({ recap }: RecapControlsProps): ReactElement {
  const isReady = recap.recap !== null && !recap.isWriting;
  return (
    <>
      {recap.failure && (
        <p role="alert" className="px-5 pb-2">
          {recap.failure}
        </p>
      )}
      <p role="status" className={recap.note ? 'px-5 pb-2 text-muted-foreground' : 'sr-only'}>
        {recap.note ?? (isReady && 'Your catch-up is ready.')}
      </p>
    </>
  );
}
