/** A workflow's progress at a glance: one thin segment per agent, grouped by phase, coloured by how
 * each is doing (violet live, red failed, grey done, faint still to come). */

import type { AgentRow, RailPhase } from '../../../lib/agent-chat/agents/agent-rows';
import { cn } from '../../../lib/utils';

/** Past this many agents a segment each gets too thin to read: one per phase instead. */
const MAX_SEGMENTS = 40;
/** Wide enough per segment to read as a count, never wider than its row. */
const SEGMENT_PX = 14;

const TONES = {
  live: 'bg-primary',
  failed: 'bg-destructive',
  done: 'bg-foreground/35',
  'up-next': 'bg-foreground/10',
} as const;

/** Also colours a hive's squares, so a big phase reads the same as its bar. */
export function memberTone({ state }: AgentRow): string {
  if (state === 'failed') return TONES.failed;
  if (state === 'up-next') return TONES['up-next'];
  if (state === 'done' || state === 'stopped' || state === 'ended') return TONES.done;
  return TONES.live;
}

export function PhaseBar({
  phases,
  className,
}: {
  phases: readonly RailPhase[];
  className?: string;
}) {
  const total = phases.reduce((n, phase) => n + phase.members.length, 0);
  const segments = total > MAX_SEGMENTS ? phases.length : total;
  return (
    <span
      aria-hidden
      className={cn('flex h-[3px] w-full gap-1', className)}
      style={{ maxWidth: segments * SEGMENT_PX }}
    >
      {phases.map((phase) => (
        <span key={phase.index} className="flex gap-px" style={{ flexGrow: phase.members.length }}>
          {total > MAX_SEGMENTS ? (
            <Segment tone={TONES[phase.state]} />
          ) : (
            phase.members.map((member) => (
              <Segment key={member.entry.id} tone={memberTone(member)} />
            ))
          )}
        </span>
      ))}
    </span>
  );
}

function Segment({ tone }: { tone: string }) {
  return <span className={cn('h-full flex-1 rounded-full transition-colors duration-300', tone)} />;
}
