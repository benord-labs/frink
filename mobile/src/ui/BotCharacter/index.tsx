import { useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  BODY_DRAWINGS,
  BOT_COLOUR_HEX,
  FRINK_PIXELS,
  FRINK_PIXELS_WIDE,
  HAT_DRAWINGS,
  isPaleLook,
} from '@frink/shared/lib/bot/character';
import { knownBotProfile, type BotProfile } from '@frink/shared/types/bot';
import { useReduceMotion } from '../glyphs';
import { useTheme } from '../theme';
import { mix } from './colour';
import { type BotMood, moveOf } from './motion';

export type { BotMood } from './motion';

const INK = '#1c1a22';
/** Around a pale look on a light page. */
const EDGE = { stroke: '#a5a5ad', strokeWidth: 1, strokeLinejoin: 'round' } as const;
const LINE = { fill: 'none', stroke: INK, strokeWidth: 1.35, strokeLinecap: 'round' } as const;

/** Lit from the top left, as on the desktop. */
function Body({ look, edge }: { look: BotProfile; edge: boolean }) {
  const id = useId();
  const hex = BOT_COLOUR_HEX[look.colour];
  const { paths, stroke = 0 } = BODY_DRAWINGS[look.body];
  if (!paths) return <FrinkBody hex={hex} />;
  const paint = `url(#${id})`;
  return (
    <>
      <Defs>
        <RadialGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          cx={10.2}
          cy={6.4}
          rx={24}
          ry={24}
          fx={10.2}
          fy={6.4}
        >
          <Stop offset="0" stopColor={mix(hex, 62, '#ffffff')} />
          <Stop offset="0.55" stopColor={hex} />
          <Stop offset="1" stopColor={mix(hex, 84, '#160c30')} />
        </RadialGradient>
      </Defs>
      {edge && paths.map((path) => <Path key={path} d={path} {...EDGE} strokeWidth={stroke + 1} />)}
      {paths.map((path) => (
        <Path
          key={path}
          d={path}
          fill={paint}
          stroke={stroke ? paint : undefined}
          strokeWidth={stroke}
          strokeLinejoin="round"
        />
      ))}
    </>
  );
}

function FrinkBody({ hex }: { hex: string }) {
  const tones = new Map([
    ['hair', mix(hex, 82, '#000000')],
    ['hairLight', mix(hex, 78, '#ffffff')],
  ]);
  return (
    <G transform={`translate(${16 - (FRINK_PIXELS_WIDE / 2) * 1.95} 1.2) scale(1.95)`}>
      {FRINK_PIXELS.map(({ fill, path }) => (
        <Path key={fill} d={path} fill={tones.get(fill) ?? fill} />
      ))}
    </G>
  );
}

function Eye({ mood, closed, small }: { mood: BotMood; closed: boolean; small: boolean }) {
  if (mood === 'done') return <Path {...LINE} d="M-1.9.8C-1.3-1.5 1.3-1.5 1.9.8" />;
  if (mood === 'asleep') return <Path {...LINE} d="M-1.9-.2C-1.2 1.4 1.2 1.4 1.9-.2" />;
  const size = small ? 1.25 : mood === 'needs_you' ? 1.14 : 1;
  return (
    <G transform={`scale(${size} ${closed ? 0.08 : size})`}>
      <Ellipse rx={1.55} ry={2.3} fill={INK} />
      <Circle cx={0.5} cy={-0.95} r={0.55} fill="#ffffff" />
    </G>
  );
}

/** Glasses for work. Frink never takes his off, so his light up instead. */
function Glasses({ body }: Pick<BotProfile, 'body'>) {
  const { left, right, y } = BODY_DRAWINGS[body].eyes;
  if (body === 'frink')
    return <Path fill="#ffe08a" d="M9.18 18.75h3.9v3.9h-3.9zM18.93 18.75h3.9v3.9h-3.9z" />;
  const lens = {
    y: y - 3,
    width: 5.6,
    height: 5.8,
    rx: 1.7,
    fill: 'rgba(214,239,255,0.3)',
    stroke: '#2b2b45',
    strokeWidth: 1.05,
  };
  return (
    <>
      <Rect x={left - 3} {...lens} />
      <Rect x={right - 2.6} {...lens} />
      <Path
        d={`M${left + 2.6} ${y - 0.8}H${right - 2.6}`}
        stroke={lens.stroke}
        strokeWidth={lens.strokeWidth}
      />
    </>
  );
}

const BLINK_MS = 120;

/** Eyes shut for a moment, every few seconds. */
function useBlink(active: boolean): boolean {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!active) return setClosed(false);
    const next = closed ? BLINK_MS : 2_600 + Math.random() * 4_000;
    const timer = setTimeout(() => setClosed(!closed), next);
    return () => clearTimeout(timer);
  }, [active, closed]);
  return closed;
}

/** Plays a mood's move, or `hops` once more whenever that number grows. */
function useMove(mood: BotMood, hops: number, reduce: boolean) {
  const value = useRef(new Animated.Value(0)).current;
  const [hopped, setHopped] = useState(hops);
  const isHopping = hopped !== hops && !reduce;
  const move = moveOf(isHopping ? 'done' : mood);
  const { ms, times } = move;
  useEffect(() => {
    value.setValue(0);
    if (reduce || times === 0) return;
    const once = Animated.timing(value, {
      toValue: 1,
      duration: ms,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    const play = Animated.loop(once, { iterations: isHopping ? 1 : times });
    play.start(({ finished }) => finished && setHopped(hops));
    return () => play.stop();
  }, [value, ms, times, isHopping, hops, reduce]);
  const { inputRange } = move;
  return [
    {
      translateY: (size: number) =>
        value.interpolate({ inputRange, outputRange: move.y.map((y) => y * size) }),
    },
    { rotate: value.interpolate({ inputRange, outputRange: move.turn }) },
    { scaleX: value.interpolate({ inputRange, outputRange: move.wide }) },
    { scaleY: value.interpolate({ inputRange, outputRange: move.tall }) },
  ] as const;
}

/** Frink's bot, from the desktop's own shapes and colours. Its face is its status; it is decoration to
 * VoiceOver, so label what holds it. A hat reaches about a quarter of `size` above it. */
export function BotCharacter({
  look,
  mood = 'idle',
  size,
  hops = 0,
}: {
  look: BotProfile;
  mood?: BotMood;
  size: number;
  /** Raise it by one for a hop. */
  hops?: number;
}) {
  const t = useTheme();
  const reduce = useReduceMotion();
  // A newer computer may send a look this app doesn't draw yet.
  const known = knownBotProfile(look);
  const { eyes, hat: brim } = BODY_DRAWINGS[known.body];
  const closed = useBlink(!reduce && mood !== 'asleep' && mood !== 'done');
  const [lift, ...pose] = useMove(mood, hops, reduce);
  const eyeScale = known.body === 'frink' ? 0.62 : 1;
  const working = mood === 'working';
  const edge = !t.dark && isPaleLook(known);
  const hat = HAT_DRAWINGS[known.hat];
  const eye = (x: number) => (
    <G transform={`translate(${x} ${eyes.y + (working ? 0.8 : 0)}) scale(${eyeScale})`}>
      <Eye mood={mood} closed={closed} small={size < 24} />
    </G>
  );
  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width: size, height: size }}
    >
      <Animated.View
        style={{
          width: size,
          height: size,
          transformOrigin: '50% 87.5%',
          transform: [{ translateY: lift.translateY(size) }, ...pose],
        }}
      >
        {/* The drawing is 32 by 32; the box around it leaves room for a hat. */}
        <Svg
          viewBox="-4 -8 40 40"
          width={size * 1.25}
          height={size * 1.25}
          style={{ position: 'absolute', left: -size / 8, top: -size / 4 }}
        >
          <Body look={known} edge={edge} />
          {working && <Glasses body={known.body} />}
          {eye(eyes.left)}
          {eye(eyes.right)}
          <G transform={`translate(${brim.x} ${brim.y}) rotate(${brim.tilt}) scale(0.92)`}>
            {edge && hat.map(({ d, fill }) => fill && <Path key={d} d={d} {...EDGE} />)}
            {hat.map(({ d, fill = 'none', ...line }) => (
              <Path key={d} d={d} fill={fill} strokeLinecap="round" {...line} />
            ))}
          </G>
        </Svg>
      </Animated.View>
      {mood === 'asleep' && (
        <Svg
          viewBox="0 0 32 32"
          width={size}
          height={size}
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <Path
            d="M25 7h3l-3 3.4h3M29 1.6h2l-2 2.3h2"
            fill="none"
            stroke={t.muted}
            strokeWidth={1.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      )}
    </View>
  );
}
