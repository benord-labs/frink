/** As Settings lists them. The first is the default, so it must need no account. */
export const VOICE_ENGINES = ['local', 'elevenlabs', 'system'] as const;
export type VoiceEngine = (typeof VOICE_ENGINES)[number];

export type Voice = { id: string; name: string; detail: string | null };

export type VoiceSettings = {
  engine: VoiceEngine;
  /** The chosen voice for each engine; null means that engine's default. */
  voices: Record<VoiceEngine, string | null>;
  /** 1 is normal. A request keeps the speed saved when it began. */
  speed: number;
};

/** A one-time download, for a voice or for listening. Sizes are bytes. */
export type DownloadState =
  | { kind: 'unsupported'; reason: string }
  | { kind: 'missing'; size: number }
  | { kind: 'downloading'; received: number; size: number }
  | { kind: 'ready'; size: number }
  | { kind: 'failed'; reason: string; size: number };

export type SpeakRequest = { id: string; text: string };

/** Audio for one sentence of a request, in order: 16-bit mono PCM. */
export type VoiceChunk = {
  id: string;
  index: number;
  sampleRate: number;
  /** The speed it was spoken at. The player makes up the rest when the person wants another. */
  speed: number;
  pcm: ArrayBuffer;
};
/** The end of a request; `error` is a plain sentence the person can act on. */
export type VoiceEnd = { id: string; error: string | null };

export const VOICE_CHUNK = 'voice:chunk';
export const VOICE_END = 'voice:end';
export const LOCAL_VOICE_CHANGED = 'voice:local-changed';
export type VoiceChannel = typeof VOICE_CHUNK | typeof VOICE_END | typeof LOCAL_VOICE_CHANGED;
