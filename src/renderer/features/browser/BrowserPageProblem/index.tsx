import { Button } from '@benord-labs/frink-primitives';
import { CircleAlert } from 'lucide-react';
import { isLocalNotRunning, loadErrorReason } from '../../../../shared/lib/browser/load-error';
import type { BrowserPageState } from '../../../../shared/types/browser';

type BrowserPageProblemProps = {
  page: BrowserPageState;
  /** The added app this page belongs to; a chat's page has none. */
  appName?: string;
  /** Frink runs that app itself, so trying again starts it. */
  isRunByFrink?: boolean;
  onRetry: () => void;
};

function explain({
  page,
  appName,
  isRunByFrink,
}: Pick<BrowserPageProblemProps, 'page' | 'appName' | 'isRunByFrink'>) {
  const failure = page.crashed ? null : page.loadError;
  const subject = appName ?? 'This page';
  if (!failure) {
    return {
      heading: `${subject} stopped working`,
      hint: 'It may have run out of memory. Try opening it again.',
    };
  }
  if (appName && isLocalNotRunning(failure)) {
    const hint = isRunByFrink ? 'Try again and Frink will start it.' : 'Start it, then try again.';
    return { heading: `${appName} isn't running`, hint };
  }
  return { heading: `${subject} didn't load`, hint: loadErrorReason(failure), failure };
}

/** In place of a page that crashed or could not be reached, with one way forward. */
export function BrowserPageProblem({ onRetry, ...problem }: BrowserPageProblemProps) {
  const { page } = problem;
  const { heading, hint, failure } = explain(problem);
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
        {page.loading ? 'Trying again…' : 'Try again'}
      </Button>
    </div>
  );
}
