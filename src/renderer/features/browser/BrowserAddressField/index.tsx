import { Input } from '@benord-labs/frink-primitives';
import { type KeyboardEvent, type Ref, useId, useState } from 'react';
import { BrowserUrlError, resolveAddressBarInput } from '../../../../shared/lib/browser/origin';
import type { DevServerTarget } from '../../../../shared/types/browser';
import { type AddressSuggestion, addressSuggestions, addressText } from '@/lib/browser/page-labels';
import { overlayContentBase } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';

type BrowserAddressFieldProps = {
  /** The page's address; empty before any page is open. */
  url: string;
  devServers: DevServerTarget[];
  recentUrls: string[];
  onOpen: (url: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
};

/** -1 is the typed text itself; arrows wrap through the suggestions and back to it. */
function cycleHighlight(current: number, step: number, count: number): number {
  const next = current + step;
  if (next < -1) return count - 1;
  return next >= count ? -1 : next;
}

function resolveDraft(draft: string): { url: string } | { error: string } {
  try {
    return { url: resolveAddressBarInput(draft) };
  } catch (error) {
    if (error instanceof BrowserUrlError) return { error: error.message };
    throw error;
  }
}

type AddressKeyContext = {
  picked: AddressSuggestion | undefined;
  typed: string | null;
  count: number;
  reset: (input: HTMLElement) => void;
  finish: (target: string, input: HTMLElement) => void;
  setError: (error: string) => void;
  setHighlight: (update: (current: number) => number) => void;
};

const HIGHLIGHT_STEPS = new Map([
  ['ArrowDown', 1],
  ['ArrowUp', -1],
]);

/** Esc puts the page address back, arrows move the highlight, Enter opens the pick or the text. */
function onAddressKeyDown(event: KeyboardEvent<HTMLInputElement>, ctx: AddressKeyContext): void {
  const input = event.currentTarget;
  const step = HIGHLIGHT_STEPS.get(event.key);
  if (event.key === 'Escape') {
    event.preventDefault();
    ctx.reset(input);
  } else if (step !== undefined) {
    event.preventDefault();
    ctx.setHighlight((current) => cycleHighlight(current, step, ctx.count));
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const resolved = ctx.picked ? { url: ctx.picked.url } : resolveDraft(ctx.typed ?? input.value);
    if ('error' in resolved) ctx.setError(resolved.error);
    else ctx.finish(resolved.url, input);
  }
}

type AddressSuggestionsProps = {
  listId: string;
  error: string | null;
  suggestions: AddressSuggestion[];
  highlight: number;
  onPick: (url: string) => void;
};

/** The popup under the field: the typing error, if any, then the suggestions. */
function AddressSuggestions({
  listId,
  error,
  suggestions,
  highlight,
  onPick,
}: AddressSuggestionsProps) {
  return (
    // The page is a native view drawn above the DOM, so this popup marks itself as an occluder.
    <div
      data-native-view-occluder=""
      className={cn(overlayContentBase, 'absolute inset-x-0 top-full mt-1 py-1')}
    >
      {error && (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {error}
        </p>
      )}
      <div id={listId} role="listbox" aria-label="Suggestions">
        {suggestions.map((entry, index) => (
          <div
            key={entry.url}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === highlight}
            className={cn(
              'flex cursor-pointer items-baseline gap-2 px-2 py-1 text-xs',
              index === highlight ? 'bg-foreground/10' : 'hover:bg-foreground/5',
            )}
            // Keep focus in the field, so blur does not close the list before the click lands.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(entry.url)}
          >
            <span className="truncate text-foreground">{entry.primary}</span>
            {entry.secondary && (
              <span className="shrink-0 text-muted-foreground">{entry.secondary}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The field's typing state, and the suggestion list it shows while focused. */
function useAddressField({
  devServers,
  recentUrls,
}: Pick<BrowserAddressFieldProps, 'devServers' | 'recentUrls'>) {
  const listId = useId();
  const inputId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const suggestions = focused ? addressSuggestions(devServers, recentUrls, draft) : [];
  const open = focused && (suggestions.length > 0 || error !== null);
  return {
    listId,
    inputId,
    draft,
    setDraft,
    setFocused,
    highlight,
    setHighlight,
    error,
    setError,
    suggestions,
    open,
  };
}

/** The address bar: Enter opens what was typed (or a search), Esc puts the page address back. */
export function BrowserAddressField({
  url,
  devServers,
  recentUrls,
  onOpen,
  inputRef,
  autoFocus,
}: BrowserAddressFieldProps) {
  const field = useAddressField({ devServers, recentUrls });
  const { listId, inputId, draft, setDraft, setFocused, highlight, setHighlight } = field;
  const { error, setError, suggestions, open } = field;

  const reset = (input: HTMLElement | null) => {
    setDraft(null);
    setError(null);
    setHighlight(-1);
    input?.blur();
  };
  const finish = (target: string, input: HTMLElement | null) => {
    reset(input);
    onOpen(target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) =>
    onAddressKeyDown(event, {
      picked: suggestions[highlight],
      typed: draft,
      count: suggestions.length,
      reset,
      finish,
      setError,
      setHighlight,
    });

  return (
    <div className="relative min-w-0 flex-1">
      <Input
        ref={inputRef}
        id={inputId}
        size="xs"
        value={draft ?? addressText(url)}
        placeholder="Type an address or search"
        aria-label="Address"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && highlight >= 0 ? `${listId}-${highlight}` : undefined}
        aria-autocomplete="list"
        role="combobox"
        spellCheck={false}
        autoFocus={autoFocus}
        error={error !== null}
        className="h-6 px-2 text-xs"
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
          setHighlight(-1);
        }}
        onFocus={(event) => {
          setFocused(true);
          event.currentTarget.select();
        }}
        onBlur={() => {
          setFocused(false);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
      />
      {open && (
        <AddressSuggestions
          listId={listId}
          error={error}
          suggestions={suggestions}
          highlight={highlight}
          onPick={(target) => finish(target, document.getElementById(inputId))}
        />
      )}
    </div>
  );
}
