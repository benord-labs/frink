import { Globe, Plus, X } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { BrowserPageState } from '../../../../shared/types/browser';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import { MAX_BROWSER_PAGES, pageTitle } from '@/lib/browser/page-labels';
import { cn } from '@/lib/utils';
import { BrowserIconButton } from '../BrowserIconButton';

type BrowserPageTabsProps = {
  pages: BrowserPageState[];
  activePageId: string | null;
  /** Site icons by pageId. */
  favicons?: Record<string, string>;
  actions: BrowserActions;
};

type PageTabProps = {
  page: BrowserPageState;
  favicon: string | undefined;
  active: boolean;
  actions: BrowserActions;
};

/** The site's icon once it has one, a spinner while loading, else a globe. */
function PageIcon({ page, favicon }: { page: BrowserPageState; favicon: string | undefined }) {
  if (favicon && !page.loading) {
    return <img src={favicon} alt="" className="size-3.5 shrink-0 rounded-sm" />;
  }
  if (page.loading) return <Spinner className="size-3.5" />;
  return <Globe className="size-3.5 shrink-0" aria-hidden />;
}

/** Arrow keys, Home and End move between tabs, as in any tab list; the moved-to page opens. */
const TAB_MOVES = new Map<string, (index: number, count: number) => number>([
  ['ArrowRight', (index, count) => (index + 1) % count],
  ['ArrowLeft', (index, count) => (index - 1 + count) % count],
  ['Home', () => 0],
  ['End', (_index, count) => count - 1],
]);

function onTabListKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  pages: BrowserPageState[],
  activePageId: string | null,
  actions: BrowserActions,
): void {
  const move = TAB_MOVES.get(event.key);
  if (!move) return;
  event.preventDefault();
  const current = Math.max(
    0,
    pages.findIndex((page) => page.pageId === activePageId),
  );
  const next = move(current, pages.length);
  actions.selectPage(pages[next].pageId);
  event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
}

function onTabKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  pageId: string,
  actions: BrowserActions,
) {
  if (event.target !== event.currentTarget) return;
  if (event.key === 'Enter' || event.key === ' ') actions.selectPage(pageId);
  if (event.key === 'Delete' || event.key === 'Backspace') actions.closePage(pageId);
}

// Each tab is its own size container, so a narrow tab sheds its title instead of scrolling.
function PageTab({ page, favicon, active, actions }: PageTabProps) {
  const title = pageTitle(page);
  const driven = page.controller.kind === 'agent';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="tab"
          tabIndex={active ? 0 : -1}
          aria-selected={active}
          aria-label={driven ? `${title}, agent is using this page` : title}
          onClick={() => actions.selectPage(page.pageId)}
          aria-keyshortcuts="Delete"
          onKeyDown={(event) => onTabKeyDown(event, page.pageId, actions)}
          className={cn(
            'group/page-tab @container/page-tab relative flex h-6 min-w-6 max-w-40 flex-1 basis-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs',
            active
              ? 'bg-foreground/10 text-foreground'
              : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
          )}
        >
          <PageIcon page={page} favicon={favicon} />
          <span className="min-w-0 flex-1 truncate @max-[4.5rem]/page-tab:hidden">{title}</span>
          {driven && (
            <span
              className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
              aria-hidden
            />
          )}
          <button
            type="button"
            aria-label={`Close ${title}`}
            onClick={(event) => {
              event.stopPropagation();
              actions.closePage(page.pageId);
            }}
            className="hidden size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground group-hover/page-tab:flex group-focus-within/page-tab:flex @max-[4.5rem]/page-tab:group-hover/page-tab:hidden"
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      </TooltipTrigger>
      <TooltipContent side="top">
        {driven ? `${title} · agent is using this page` : title}
      </TooltipContent>
    </Tooltip>
  );
}

/** One row of page tabs, shown only once a chat has two or more pages. */
export function BrowserPageTabs({ pages, activePageId, favicons, actions }: BrowserPageTabsProps) {
  if (pages.length < 2) return null;
  const full = pages.length >= MAX_BROWSER_PAGES;
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border/30 px-1.5">
      <div
        role="tablist"
        aria-label="Browser pages"
        className="flex min-w-0 flex-1 gap-0.5"
        onKeyDown={(event) => onTabListKeyDown(event, pages, activePageId, actions)}
      >
        {pages.map((page) => (
          <PageTab
            key={page.pageId}
            page={page}
            favicon={favicons?.[page.pageId]}
            active={page.pageId === activePageId}
            actions={actions}
          />
        ))}
      </div>
      <BrowserIconButton
        icon={Plus}
        label="New page"
        hint={full ? 'A chat can have 6 pages open. Close one to open another.' : 'New page'}
        disabled={full}
        onClick={() => actions.openPage()}
      />
    </div>
  );
}
