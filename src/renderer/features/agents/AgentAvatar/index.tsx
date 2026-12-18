/** An agent's small blurred-marble avatar, the one colour in the agent tabs, drawn from its seed. */

import Avatar from 'boring-avatars';
import { pickByName } from '@/lib/themes/pick-by-name';
import { cn } from '@/lib/utils';

/** Soft blue, sky, cyan and pink, mixed per avatar so each agent reads as itself; none leans
 * violet, amber, orange, red or green, which the tabs keep for state. */
const PALETTES: [string[], ...string[][]] = [
  ['#F9A8D4', '#7DD3FC', '#BAE6FD', '#F472B6'],
  ['#93C5FD', '#FBCFE8', '#67E8F9', '#3B82F6'],
  ['#A5F3FC', '#F472B6', '#93C5FD', '#38BDF8'],
  ['#67E8F9', '#F9A8D4', '#3B82F6', '#22D3EE'],
  ['#FBCFE8', '#60A5FA', '#A5F3FC', '#F472B6'],
  ['#7DD3FC', '#BFDBFE', '#F472B6', '#0EA5E9'],
];

type AgentAvatarProps = {
  seed: string;
  size?: number;
  /** The type of the title line it sits beside, e.g. `text-sm leading-6`, when not inherited. */
  line?: string;
};

/** Sits on its title line's x-height middle (CSS `vertical-align: middle`), so it centres on the
 * lowercase words; centred on the line box, it reads a pixel high. */
export function AgentAvatar({ seed, size = 20, line }: AgentAvatarProps) {
  return (
    <span className={cn('shrink-0', line)}>
      <Avatar
        name={seed}
        variant="marble"
        colors={pickByName(PALETTES, seed)}
        size={size}
        aria-hidden
        className="inline align-middle"
      />
    </span>
  );
}
