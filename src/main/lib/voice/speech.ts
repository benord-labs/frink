import log from 'electron-log';
import type { VoiceChunk } from '../../../shared/types/voice';

/** A failure whose message is a plain sentence the person can act on. */
export class VoiceError extends Error {
  override name = 'VoiceError';
}

/** What to tell the person: the failure's own sentence, or `otherwise` with the cause logged. */
export function plainReason(cause: unknown, otherwise: string): string {
  if (cause instanceof VoiceError) return cause.message;
  log.warn(`[voice] ${String(cause)}`);
  return otherwise;
}

/** The audio of one sentence. */
export type Speech = Pick<VoiceChunk, 'pcm' | 'sampleRate' | 'speed'>;
