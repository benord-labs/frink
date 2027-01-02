import { Input } from '@benord-labs/frink-primitives';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import type { BrowserFindResult, BrowserPageState } from '../../../../shared/types/browser';
import type { Finding } from '@/lib/browser/find/use-finding';
import { type FindClient, usePageFind } from '@/lib/browser/find/use-page-find';
import { BrowserIconButton } from '../BrowserIconButton';

type BrowserFindBarProps = {
  chatId: string;
  page: BrowserPageState;
  finding: Finding;
  client?: FindClient;
};

function countLabel(result: BrowserFindResult | null): string {
  if (!result) return '';
  return result.total === 0 ? 'No matches' : `${result.current} of ${result.total}`;
}

function FindRow({ chatId, page, finding, client }: BrowserFindBarProps) {
  const find = usePageFind(chatId, page, client);
  const field = useRef<HTMLInputElement>(null);
  // Asked again while open, the cursor goes back to the field.
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [finding.asked]);

  const close = (): void => {
    find.leave();
    finding.close();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    const isNext = event.key === 'Enter' && event.target === field.current;
    if (event.key !== 'Escape' && !isNext) return;
    event.preventDefault();
    // Escape here only closes this row: it must not also leave full screen or stop the agent.
    event.stopPropagation();
    if (isNext) find.step(!event.shiftKey);
    else close();
  };

  const nowhere = !find.text || find.result?.total === 0;
  return (
    <div
      role="search"
      aria-label="Find on this page"
      className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border/30 px-1.5"
      onKeyDown={onKeyDown}
    >
      <Input
        ref={field}
        size="xs"
        value={find.text}
        placeholder="Find on this page"
        aria-label="Find on this page"
        spellCheck={false}
        className="h-6 min-w-0 flex-1 px-2 text-xs"
        onChange={(event) => find.type(event.target.value)}
      />
      <span role="status" className="shrink-0 px-2 text-xs text-muted-foreground tabular-nums">
        {countLabel(find.result)}
      </span>
      <BrowserIconButton
        icon={ChevronUp}
        label="Previous match"
        disabled={nowhere}
        onClick={() => find.step(false)}
      />
      <BrowserIconButton
        icon={ChevronDown}
        label="Next match"
        disabled={nowhere}
        onClick={() => find.step(true)}
      />
      <BrowserIconButton icon={X} label="Close find" onClick={close} />
    </div>
  );
}

/** Finds words on the page. A row of its own, as anything over the page would freeze it. */
export function BrowserFindBar(props: BrowserFindBarProps) {
  if (props.finding.asked === null) return null;
  return <FindRow key={props.page.pageId} {...props} />;
}
