import { cn } from '../../../lib/utils';

/** Elevated glass (`glass-float`, blurred) for inline agent cards (trigger/task/answers).
 *  Outer shadows only: the glass rim replaces the top line. */
export function agentsChatBubbleSurfaceClass(): string {
  return cn(
    'relative rounded-2xl border border-border text-card-foreground glass-float',
    'shadow-[0_1px_2px_-1px_hsl(var(--background)/0.45)] dark:shadow-[0_0_0_1px_hsl(var(--border)/0.2)]',
    'contrast-more:border-border contrast-more:bg-input-background',
  );
}

/**
 * Composer surface: `.unified-sidebar-glass` chrome plus `glass-float`, with `chat-composer-glass`
 * (agents-styles.css) setting its border, shadow and a wider radius (1rem vs 0.75rem), and
 * `composer-slot-surface` squaring its top under a stacked card.
 */
function agentsChatComposerSurfaceClass(): string {
  return cn(
    'unified-sidebar-glass chat-composer-glass composer-slot-surface glass-float relative text-card-foreground',
  );
}

/** What you wrote: a quiet block as wide as its words. Glass would read as a second message box. */
export const USER_BUBBLE_CLASS =
  'relative w-fit min-w-0 max-w-[85%] rounded-2xl bg-foreground/7 px-3.5 py-2 text-sm text-foreground whitespace-pre-wrap wrap-anywhere dark:bg-foreground/10 contrast-more:border contrast-more:border-border';

/** `pl-1.5` matches the icon's inset in the 28px icon-only square ((28 - 16) / 2), so the icon
 *  stays put when a label appears or goes. */
const COMPOSER_CONTROL_BASE_CLASS =
  'h-7 gap-1.5 rounded-md pl-1.5 pr-2 text-muted-foreground transition-[background-color,color] duration-150 ease-out hover:bg-foreground/5 hover:text-foreground';

/** The square icon buttons beside Send. */
export const COMPOSER_ICON_BUTTON_CLASS =
  'h-7 w-7 shrink-0 rounded-md text-muted-foreground outline-offset-2 hover:bg-foreground/5 hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring/70';

/** Composer controls: icon + label on a wide composer, icon-only below the measured 36rem tier.
 *  Keyed on the `@container/composer` wrapper; see docs/decisions/chat-composer-narrow-pane-layout. */
export const COMPOSER_CONTROL_CLASS = `${COMPOSER_CONTROL_BASE_CLASS} shrink-0 @max-[36rem]/composer:w-7 @max-[36rem]/composer:gap-0 @max-[36rem]/composer:px-0`;
/** The text half of a control; only the icon survives below the tier. */
export const COMPOSER_CONTROL_LABEL_CLASS = 'text-sm @max-[36rem]/composer:hidden';

/** The model is the row's elastic control and its last label to go: the name holds to 260px of
 *  composer, where Opus 5 still fits beside the context ring (measured; see the decision axis). */
export const COMPOSER_MODEL_CONTROL_CLASS = `${COMPOSER_CONTROL_BASE_CLASS} min-w-0 @max-[16.25rem]/composer:w-7 @max-[16.25rem]/composer:gap-0 @max-[16.25rem]/composer:px-0`;
export const COMPOSER_MODEL_LABEL_CLASS =
  'min-w-0 truncate text-sm @max-[16.25rem]/composer:hidden';
/** Tier suffix and chevron go before the name, at the widest Claude or Codex label's measured fit;
 *  an Ultra label is a word longer, so it has its own tier. */
export const COMPOSER_MODEL_DETAIL_CLASS = '@max-[25.25rem]/composer:hidden';
export const COMPOSER_MODEL_ULTRA_DETAIL_CLASS = '@max-[30rem]/composer:hidden';
/** Between the detail and name tiers the tier reads as a short effort token ("Opus 5.5 · XH");
 *  19.5rem holds it beside every Opus and Fable name (text widths measured in Electron). */
export const COMPOSER_MODEL_EFFORT_CLASS =
  'hidden @max-[25.25rem]/composer:inline @max-[19.5rem]/composer:hidden';
export const COMPOSER_MODEL_ULTRA_EFFORT_CLASS =
  'hidden @max-[30rem]/composer:inline @max-[19.5rem]/composer:hidden';
/** Once the word "Ultra" is gone its chroma moves onto what is left: the name, then the glyph. */
export const COMPOSER_ULTRA_NAME_CLASS =
  '@max-[19.5rem]/composer:chroma-text @max-[19.5rem]/composer:chroma-text-animate';
export const COMPOSER_ULTRA_GLYPH_CLASS = 'hidden @max-[16.25rem]/composer:inline-flex';
export const COMPOSER_PLAIN_GLYPH_CLASS = '@max-[16.25rem]/composer:hidden';

/** Tiniest widths shed reference before controls: the context ring first, then attach. Sums of
 *  28px boxes: the icon row needs 188px with both, 158px without the ring. */
export const HIDE_CONTEXT_RING_TIER = '@max-[13.5rem]/composer:hidden';
/** `sr-only`, not `hidden`: out of the row but still in the tab order, so Tab + Enter opens the
 *  file picker at a width with no room for the button; mouse users still paste or drop. */
export const HIDE_ATTACH_TIER = '@max-[11.5rem]/composer:sr-only';
/** The microphone leaves before any label does, so every narrower tier keeps its measured fit. Its
 *  shortcut and Tab still reach it. */
export const HIDE_DICTATION_TIER = '@max-[27.25rem]/composer:sr-only';

/** The toolbar's left group, shared by both composers: one line, never wrapping, and clipped so it
 *  can never paint over the send button when even the icon row does not fit. */
export const COMPOSER_ACTION_ROW_CLASS =
  'flex min-w-0 flex-1 flex-nowrap items-center gap-0.5 overflow-hidden';

/** Composer shell: the bubbles' glass, so the transcript blurs as it scrolls under. The drop and
 *  focus rings hug the rim: a ring offset paints a solid band that cuts through the transcript. */
export function agentsChatComposerShellClass(isDragOver: boolean, isFocused: boolean): string {
  return cn(
    agentsChatComposerSurfaceClass(),
    'z-10 gap-2 p-3 transition-shadow duration-150',
    isDragOver && 'ring-2 ring-primary/45',
    isFocused && !isDragOver && 'ring-2 ring-primary/40',
  );
}
