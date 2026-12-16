import { Button } from '@benord-labs/frink-primitives';
import { CircleAlert } from 'lucide-react';
import { loadErrorReason } from '../../../../shared/lib/browser/load-error';
import type { BrowserPageState } from '../../../../shared/types/browser';

type BrowserPageProblemProps = { page: BrowserPageState; onRetry: () => void };

/** In place of a page that crashed or could not be reached, with one way forward. */
export function BrowserPageProblem({ page, onRetry }: BrowserPageProblemProps) {
  const failure = page.crashed ? null : page.loadError;
  const heading = failure ? "This page didn't load" : 'This page stopped working';
  const hint = failure
    ? loadErrorReason(failure)
    : 'It may have run out of memory. Try opening it again.';
  return (
    <div
      role="alert"
      className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <CircleAlert className="size-5 text-muted-foreground" aria-hidden />
      <p className="text-sm text-foreground">{heading}</p>
      <p className="max-w-72 text-sm text-muted-foreground">{hint}</p>
      {failure && (
        <p className="max-w-72 truncate text-xs text-muted-foreground/70" title={failure.url}>
          {failure.description}
        </p>
      )}
      <Button
        variant="secondary"
        size="xs"
        className="mt-1 text-xs"
        disabled={page.loading}
        onClick={onRetry}
      >
        {page.loading ? 'Trying again…' : 'Retry'}
      </Button>
    </div>
  );
}
