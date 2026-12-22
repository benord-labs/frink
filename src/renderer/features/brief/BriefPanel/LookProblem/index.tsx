import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import type { LookState } from '@/lib/brief/use-look';

/** Why there is no picture, and what to do about it. */
export function LookProblem({ look }: { look: LookState }): ReactElement | null {
  if (!look.problem) return null;
  if (look.problem === 'failed') {
    return (
      <p role="alert" className="px-5 pt-3">
        Frink could not take a picture of this screen. Try again.
      </p>
    );
  }
  return (
    <div className="flex items-center gap-3 py-1 pt-3 pr-3 pl-5">
      <p role="alert" className="flex-1">
        Frink needs your permission to see the screen. Turn on Frink under Screen Recording, then
        try again. You may need to restart Frink first.
      </p>
      <Button variant="secondary" onClick={look.openSettings}>
        Open System Settings
      </Button>
    </div>
  );
}
