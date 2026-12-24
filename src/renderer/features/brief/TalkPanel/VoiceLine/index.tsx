import { type ReactElement, type RefObject, useEffect, useRef } from 'react';
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion';
import type { TalkAudio } from '@/lib/brief/talk/audio';
import {
  BAR_PITCH,
  CALM_MS,
  createVoiceLine,
  DOT,
  isStill,
  type VoiceLineMode,
} from '@/lib/brief/talk/voice-line';
import { cn } from '@/lib/utils';

const HEIGHT = 36;
const FRAME_MS = 1000 / 30;
/** After this long without movement nothing is drawn until there is sound again. */
const REST_MS = 500;

/** Draws rounded bars, centred. Always black: the theme turns them light, so a line at rest changes
 * with it and needs no redraw. */
function draw(canvas: HTMLCanvasElement, lengths: number[], width: number): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const scale = window.devicePixelRatio;
  const [wide, tall] = [canvas.clientWidth * scale, HEIGHT * scale];
  if (canvas.width !== wide || canvas.height !== tall) [canvas.width, canvas.height] = [wide, tall];
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, canvas.clientWidth, HEIGHT);
  const left = (canvas.clientWidth - (lengths.length - 1) * BAR_PITCH) / 2;
  context.beginPath();
  for (const [at, length] of lengths.entries()) {
    const thick = Math.max(width, length > DOT + 0.5 ? width : DOT);
    context.roundRect(
      left + at * BAR_PITCH - thick / 2,
      (HEIGHT - length) / 2,
      thick,
      length,
      thick / 2,
    );
  }
  context.fill();
}

type VoiceLineProps = { mode: VoiceLineMode; audio: RefObject<TalkAudio | null> };

/** The sound of whoever is speaking, moving outward from the middle. Decoration only: the words
 * and the status beside it say the same. */
export function VoiceLine({ mode, audio }: VoiceLineProps): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const line = useRef<ReturnType<typeof createVoiceLine> | null>(null);
  const isCalm = usePrefersReducedMotion();

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const bars = (line.current ??= createVoiceLine());
    const who = mode === 'frink' ? 'frink' : 'you';
    const width = mode === 'frink' ? 1 : 2;
    const between = isCalm ? CALM_MS : FRAME_MS;
    let frame = 0;
    let drawnAt = performance.now();
    let movedAt = drawnAt;

    function tick(now: number): void {
      frame = requestAnimationFrame(tick);
      const passed = now - drawnAt;
      if (!surface || passed < between - 2) return;
      drawnAt = now;
      const count = Math.floor(surface.clientWidth / BAR_PITCH);
      const isSounding = mode === 'you' || mode === 'frink';
      const level = isSounding ? (audio.current?.levelOf(who) ?? 0) : 0;
      const lengths = isCalm
        ? bars.calm(count, level)
        : bars.next(Math.min(passed, 100), count, mode, level);
      draw(surface, lengths, width);
      if (!isStill(lengths) || mode === 'thinking') movedAt = now;
      // Frink's own voice gives no sign when it starts again, so only the microphone may rest.
      if (now - movedAt > REST_MS && mode !== 'frink') {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    }
    function wake(): void {
      movedAt = performance.now();
      if (frame) return;
      drawnAt = movedAt;
      frame = requestAnimationFrame(tick);
    }
    const listener = () => {
      if ((audio.current?.levelOf('you') ?? 0) > 0.02) wake();
    };
    const heard = audio.current;
    heard?.setOnSound(listener);
    wake();
    return () => {
      cancelAnimationFrame(frame);
      heard?.setOnSound(() => undefined);
    };
  }, [mode, isCalm, audio]);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className={cn('block h-9 w-full dark:invert', mode === 'you' ? 'opacity-90' : 'opacity-60')}
    />
  );
}
