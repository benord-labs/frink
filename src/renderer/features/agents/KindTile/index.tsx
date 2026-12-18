/** What an item is, as a small rounded tile, with a badge on its corner for how it is doing: violet
 * while live, amber when it needs you, red when it failed, green just after it finished. */

import {
  Activity,
  Bot,
  Check,
  Hand,
  Hourglass,
  LoaderCircle,
  type LucideIcon,
  Pause,
  PlugZap,
  Square,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { AgentActivityKind } from '../../../../shared/types/wake-hold/agent-activity';
import { Spinner } from '../../../components/ui/spinner';
import { type DisplayState, STATE_LABEL } from '../../../lib/agent-chat/agents/display-state';
import type { TileLook } from '../../../lib/agent-chat/agents/kind';
import { cn } from '../../../lib/utils';

export const KIND_ICONS: Record<AgentActivityKind, LucideIcon> = {
  agent: Bot,
  'workflow-agent': Bot,
  workflow: Workflow,
  command: Terminal,
  watcher: Activity,
  'background-task': PlugZap,
};

const SIZES = {
  sm: { box: 'size-[18px]', glyph: 'size-3' },
  md: { box: 'size-[22px]', glyph: 'size-3.5' },
  lg: { box: 'size-7', glyph: 'size-4' },
} as const;

const NEUTRAL = 'bg-foreground/[0.05] text-muted-foreground';
const LIVE = 'bg-primary/12 text-primary';
const TILE_TONES: Partial<Record<DisplayState, string>> = {
  working: LIVE,
  'maybe-stuck': LIVE,
  starting: 'bg-primary/6 text-primary/60',
  'needs-you': 'bg-status-warning/15 text-warning',
  failed: 'bg-destructive/10 text-destructive',
  'up-next': 'border border-dashed border-foreground/15 text-muted-foreground',
  ended: `${NEUTRAL} opacity-60`,
};

const AMBER = 'bg-[hsl(var(--status-warning-solid))] text-white';
const GREY = 'bg-muted-foreground text-background';
const BADGES: Partial<Record<DisplayState, { icon: LucideIcon; className: string }>> = {
  'needs-you': { icon: Hand, className: AMBER },
  'maybe-stuck': { icon: Hourglass, className: AMBER },
  paused: { icon: Pause, className: GREY },
  failed: { icon: X, className: 'bg-destructive text-destructive-foreground' },
  stopped: { icon: Square, className: GREY },
  done: { icon: Check, className: 'bg-status-online text-status-online-foreground' },
};

/** The tile is cut away around its badge, so the badge never sits on a seam over glass. */
const BADGE_CUTOUT: CSSProperties = {
  mask: 'radial-gradient(circle at calc(100% - 3px) calc(100% - 3px), transparent 6.5px, #000 7px)',
};

type KindTileProps = TileLook & {
  size: keyof typeof SIZES;
  /** False holds a working badge still, past the screen's spin budget. */
  spin?: boolean;
};

export function KindTile({ kind, state, fresh, size, spin = false }: KindTileProps) {
  const badge = state ? stateBadge(state, fresh, spin) : null;
  const Icon = KIND_ICONS[kind];
  return (
    <span
      role="img"
      {...(state ? { 'aria-label': STATE_LABEL[state] } : { 'aria-hidden': true })}
      className={cn('relative inline-flex shrink-0', SIZES[size].box)}
    >
      <span
        className={cn(
          'flex size-full items-center justify-center rounded-[6px] transition-colors duration-300',
          tileTone(state, fresh),
        )}
        style={badge ? BADGE_CUTOUT : undefined}
      >
        <Icon className={SIZES[size].glyph} strokeWidth={1.75} aria-hidden />
      </span>
      {badge ? (
        <span className="absolute -right-0.5 -bottom-0.5 flex size-2.5 items-center justify-center">
          {badge}
        </span>
      ) : null}
    </span>
  );
}

function tileTone(state: DisplayState | undefined, fresh = false): string {
  if (state === 'done' && fresh) return 'bg-foreground/[0.05] text-foreground/80';
  return (state && TILE_TONES[state]) ?? NEUTRAL;
}

function stateBadge(state: DisplayState, fresh = false, spin = false): ReactNode {
  if (state === 'working') {
    return spin ? (
      <Spinner icon={LoaderCircle} speed="slow" className="size-2.5 text-primary" />
    ) : (
      <span className="size-1.5 rounded-full bg-primary" />
    );
  }
  if (state === 'starting')
    return <span className="size-2 rounded-full border-[1.5px] border-primary" />;
  const badge = BADGES[state];
  if (!badge || (state === 'done' && !fresh)) return null;
  const { icon: Glyph, className } = badge;
  return (
    <span className={cn('flex size-full items-center justify-center rounded-full', className)}>
      <Glyph className="size-[7px]" strokeWidth={3} aria-hidden />
    </span>
  );
}
