import { type ReactElement, useId } from 'react';
import type { BotProfile, BotStatus } from '../../../../shared/types/bot';
import { BOT_COLOUR_HEX } from '@/lib/bot/bot-colours';
import { watchCharacter } from '@/lib/bot/character-motion';
import { FRINK_PIXELS, FRINK_PIXELS_WIDE } from '@/lib/bot/frink-pixels';
import { cn } from '@/lib/utils';
import { BotHat } from './BotHat';
import { BODY_DRAWINGS } from './constants';
import './bot-character.css';

/** `done` lasts a moment, after a job went well. */
export type BotMood = BotStatus | 'done';

type Look = Pick<BotProfile, 'body' | 'colour' | 'hat'>;

type Props = {
  look: Look;
  mood?: BotMood;
  /** Width and height in px, 16 to 160. A hat reaches above it. */
  size: number;
  /** A picture of it, as in a picker: no moods, no blinking, no looking around. */
  still?: boolean;
  className?: string;
};

const mix = (hex: string, share: number, other: string): string =>
  `color-mix(in srgb, ${hex} ${share}%, ${other})`;

/** They need an edge on a light page. */
const PALE_HATS = new Set<BotProfile['hat']>(['beanie', 'chef', 'halo']);

/** Lit from the top left. */
function Body({ body, colour }: Pick<Look, 'body' | 'colour'>) {
  const id = useId();
  const hex = BOT_COLOUR_HEX[colour];
  const { paths, stroke } = BODY_DRAWINGS[body];
  if (!paths) return <FrinkBody hex={hex} />;
  const paint = `url(#${id})`;
  return (
    <>
      <radialGradient id={id} gradientUnits="userSpaceOnUse" cx="10.2" cy="6.4" r="24">
        <stop style={{ stopColor: mix(hex, 62, 'white') }} />
        <stop offset=".55" stopColor={hex} />
        <stop offset="1" style={{ stopColor: mix(hex, 84, '#160c30') }} />
      </radialGradient>
      <g
        className="bot-skin"
        fill={paint}
        stroke={stroke ? paint : undefined}
        strokeWidth={stroke}
        strokeLinejoin="round"
      >
        {paths.map((path) => (
          <path key={path} d={path} />
        ))}
      </g>
    </>
  );
}

function FrinkBody({ hex }: { hex: string }) {
  const tones = { hair: mix(hex, 82, 'black'), hairLight: mix(hex, 78, 'white') };
  return (
    <g
      className="bot-pixels"
      transform={`translate(${16 - (FRINK_PIXELS_WIDE / 2) * 1.95} 1.2) scale(1.95)`}
    >
      {FRINK_PIXELS.map(({ color, tone, path }) => (
        <path
          key={color}
          d={path}
          style={{
            fill: tone === 'plain' ? `#${color.toString(16).padStart(6, '0')}` : tones[tone],
          }}
        />
      ))}
    </g>
  );
}

function Eye({ x, y, scale }: { x: number; y: number; scale: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g className="bot-open">
        <ellipse rx="1.55" ry="2.3" fill="#1c1a22" />
        <circle cx=".5" cy="-.95" r=".55" fill="#fff" />
      </g>
      <path className="bot-line bot-smile" d="M-1.9.8C-1.3-1.5 1.3-1.5 1.9.8" />
      <path className="bot-line bot-shut" d="M-1.9-.2C-1.2 1.4 1.2 1.4 1.9-.2" />
    </g>
  );
}

/** Glasses for work. Frink never takes his off, so his light up instead. */
function Glasses({ body }: Pick<Look, 'body'>) {
  const { left, right, y } = BODY_DRAWINGS[body].eyes;
  if (body === 'frink') {
    return (
      <path
        className="bot-specs bot-lenses"
        d="M9.18 18.75h3.9v3.9h-3.9zM18.93 18.75h3.9v3.9h-3.9z"
      />
    );
  }
  return (
    <g className="bot-specs">
      <rect x={left - 3} y={y - 3} width="5.6" height="5.8" rx="1.7" />
      <rect x={right - 2.6} y={y - 3} width="5.6" height="5.8" rx="1.7" />
      <path d={`M${left + 2.6} ${y - 0.8}H${right - 2.6}`} />
    </g>
  );
}

/** Frink's bot. Its face is its status; it is decoration to a screen reader, so label what holds it. */
export function BotCharacter({
  look: { body, colour, hat },
  mood = 'idle',
  size,
  still = false,
  className,
}: Props): ReactElement {
  const { eyes, hat: brim } = BODY_DRAWINGS[body];
  const eyeScale = body === 'frink' ? 0.62 : 1;
  return (
    <span
      ref={still ? undefined : watchCharacter}
      aria-hidden
      data-mood={still ? undefined : mood}
      data-small={size < 24 || undefined}
      data-pale={colour === 'white' || PALE_HATS.has(hat) || undefined}
      className={cn('bot-character', className)}
      style={{ width: size, height: size }}
    >
      <span className="bot-body">
        <svg viewBox="0 0 32 32" focusable="false">
          <Body body={body} colour={colour} />
          {!still && <Glasses body={body} />}
          <g className="bot-eyes">
            <Eye x={eyes.left} y={eyes.y} scale={eyeScale} />
            <Eye x={eyes.right} y={eyes.y} scale={eyeScale} />
          </g>
          <g transform={`translate(${brim.x} ${brim.y}) rotate(${brim.tilt}) scale(.92)`}>
            <BotHat hat={hat} />
          </g>
        </svg>
      </span>
      {mood === 'asleep' && !still && (
        <svg className="bot-zz" viewBox="0 0 32 32" focusable="false">
          <path d="M25 7h3l-3 3.4h3" />
          <path d="M29 1.6h2l-2 2.3h2" />
        </svg>
      )}
    </span>
  );
}
