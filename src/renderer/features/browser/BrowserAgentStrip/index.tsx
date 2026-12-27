import { Button } from '@benord-labs/frink-primitives';
import { Bot, Hand } from 'lucide-react';
import type { BrowserPageState } from '../../../../shared/types/browser';
import type { BrowserActions } from '@/lib/browser/browser-actions';

type BrowserAgentStripProps = { page: BrowserPageState; actions: BrowserActions };

const STRIP_BUTTON = 'h-6 shrink-0 rounded-md px-2 text-xs';

/** At the bottom while an agent drives the page (or you took it over), so the page never jumps. */
export function BrowserAgentStrip({ page, actions }: BrowserAgentStripProps) {
  const { kind } = page.controller;
  if (kind === 'none') return null;
  const agent = kind === 'agent';
  // Only who has the page is announced; each step's caption would flood a screen reader.
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-t border-border/30 px-2.5 text-xs">
      {agent ? (
        <Bot className="size-4 shrink-0 text-primary" aria-hidden />
      ) : (
        <Hand className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span role="status" className="shrink-0 text-foreground">
        {agent ? 'Agent is using this page' : 'You have control'}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {agent ? page.caption : 'Hand back or send a message to let the agent carry on'}
      </span>
      {agent ? (
        <>
          <Button
            variant="secondary"
            size="xs"
            className={STRIP_BUTTON}
            onClick={() => actions.control(page.pageId, 'take')}
          >
            Take over
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className={STRIP_BUTTON}
            onClick={() => actions.control(page.pageId, 'stop')}
          >
            Stop
          </Button>
        </>
      ) : (
        <Button
          variant="secondary"
          size="xs"
          className={STRIP_BUTTON}
          onClick={() => actions.control(page.pageId, 'handBack')}
        >
          Hand back
        </Button>
      )}
    </div>
  );
}
