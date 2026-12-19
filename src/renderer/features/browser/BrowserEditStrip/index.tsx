import { Button } from '@benord-labs/frink-primitives';
import { PencilRuler, X } from 'lucide-react';
import { plural } from '@/lib/agent-chat/agents/agent-rows';
import type { PageEditor } from '@/lib/browser/use-page-editor';

type Actions = 'done' | 'changes' | 'confirm' | 'dismiss' | 'none';
type Shown = { text: string; hint?: string; actions: Actions };

const ENDED = {
  sent: 'Sent. The page updates when the agent saves the change.',
  waiting: 'Ready to send. It goes as soon as you open this chat.',
  lost: 'The page changed, so your changes were undone.',
};

function shown({ edit, notice, sending }: PageEditor): Shown | null {
  if (sending) return { text: 'Sending your changes to the agent…', actions: 'none' };
  if (notice === 'lost' || !edit) {
    return notice && notice !== 'failed' ? { text: ENDED[notice], actions: 'dismiss' } : null;
  }
  const count = edit.changes.length;
  if (edit.confirmingLeave)
    return {
      text: `Leave and undo your ${plural(count, 'change', 'changes')}?`,
      actions: 'confirm',
    };
  const actions = count > 0 ? 'changes' : 'done';
  if (notice === 'failed') return { text: 'Your changes couldn’t be sent. Try again.', actions };
  if (edit.notice === 'framed') {
    return { text: 'This part is inside an embedded frame, so it can’t be changed here.', actions };
  }
  if (edit.notice === 'stuck') {
    return {
      text: 'This page wouldn’t let every change be undone. Reload it to clear them.',
      actions,
    };
  }
  if (edit.notice === 'limit') {
    return {
      text: 'No more parts for now. Apply or undo some first.',
      actions,
    };
  }
  if (count > 0) {
    return {
      text: plural(count, 'change', 'changes'),
      hint: 'Apply asks the agent to make them in your code',
      actions,
    };
  }
  if (edit.selected) return { text: 'Change it below', actions };
  return {
    text: 'Click a part of the page to change it',
    hint: '↑ ↓ for a bigger or smaller part',
    actions,
  };
}

function StripButton(props: { label: string; primary?: boolean; onClick: () => void }) {
  return (
    <Button
      variant={props.primary ? 'secondary' : 'ghost'}
      size="xs"
      className="h-7 shrink-0 rounded-md px-2.5 text-sm"
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}

/** Under the toolbar while editing, outside the page so it never covers what you change. */
export function BrowserEditStrip({ editor }: { editor: PageEditor }) {
  const state = shown(editor);
  if (!state) return null;
  const { actions } = state;
  return (
    <div
      role="status"
      className="@container flex h-9 shrink-0 items-center gap-2 border-b border-border/30 px-2.5 text-sm"
    >
      <PencilRuler className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-foreground">{state.text}</span>
      {state.hint && (
        <span className="hidden shrink-0 text-muted-foreground @lg:inline">{state.hint}</span>
      )}
      {actions === 'done' && <StripButton label="Done" onClick={() => editor.leave(false)} />}
      {actions === 'changes' && (
        <>
          <StripButton label="Undo all" onClick={editor.undoAll} />
          <StripButton label="Apply" primary onClick={editor.apply} />
        </>
      )}
      {actions === 'confirm' && (
        <>
          <StripButton label="Keep editing" primary onClick={editor.stay} />
          <StripButton label="Undo and leave" onClick={() => editor.leave(true)} />
        </>
      )}
      {actions === 'dismiss' && (
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          aria-label="Dismiss"
          className="h-7 w-7 shrink-0 rounded-md p-0"
          onClick={editor.dismiss}
        >
          <X className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}
