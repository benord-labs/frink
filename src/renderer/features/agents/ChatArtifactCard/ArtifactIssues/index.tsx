import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { type PageIssues, requestOutcome } from '../../../../../shared/types/chat-artifacts';
import { cn } from '../../../../lib/utils';

function counted(count: number, one: string, many: string): string | null {
  if (count === 0) return null;
  return `${count} ${count === 1 ? one : many}`;
}

/** "2 console errors · 1 failed request"; empty when the page had no trouble. */
function issuesSummary(issues: PageIssues): string {
  const errors = issues.console.filter((entry) => entry.level === 'error').length;
  const warnings = issues.console.length - errors;
  return [
    counted(errors, 'console error', 'console errors'),
    counted(warnings, 'warning', 'warnings'),
    counted(issues.network.length, 'failed request', 'failed requests'),
  ]
    .filter(Boolean)
    .join(' · ');
}

function requestLine(entry: PageIssues['network'][number]): string {
  return `${entry.method} ${entry.url} · ${requestOutcome(entry)}`;
}

/** Console and network trouble seen while the picture was taken, folded until asked for. */
export function ArtifactIssues({ issues }: { issues: PageIssues }) {
  const [isOpen, setIsOpen] = useState(false);
  const summary = issuesSummary(issues);
  if (!summary) return null;
  return (
    <div className="mt-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex items-center gap-1 hover:text-foreground"
        onClick={() => setIsOpen((open) => !open)}
      >
        <ChevronRight
          className={cn('size-3 transition-transform', isOpen && 'rotate-90')}
          aria-hidden="true"
        />
        {summary}
      </button>
      {isOpen && (
        <ul className="mt-1 space-y-0.5 pl-4">
          {issues.console.map((entry, index) => (
            <li key={`console-${index}`} className="break-words">
              <span className={entry.level === 'error' ? 'text-destructive' : undefined}>
                {entry.level === 'error' ? 'Error' : 'Warning'}
              </span>
              {`: ${entry.text}`}
            </li>
          ))}
          {issues.network.map((entry, index) => (
            <li key={`network-${index}`} className="break-all">
              {requestLine(entry)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
