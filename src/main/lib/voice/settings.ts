import { VOICE_ENGINES, type VoiceSettings } from '../../../shared/types/voice';

type Stored = VoiceSettings | string | null;
/** Frink's stored preferences, by key. */
export type Preferences = {
  get: <T>(key: string) => T | undefined;
  set: (key: string, value: Stored) => void;
};
type Encryption = {
  encrypt: (value: string) => string;
  decrypt: (value: string) => string | null;
};

const SETTINGS = 'voice.settings';
const ELEVENLABS_KEY = 'voice.elevenLabsKey';
const DEFAULTS: VoiceSettings = {
  engine: VOICE_ENGINES[0],
  voices: { system: null, local: null, elevenlabs: null },
  speed: 1,
};

/** The voice choices, and the ElevenLabs key, which is only ever stored encrypted. */
export function createVoiceSettings(preferences: Preferences, { encrypt, decrypt }: Encryption) {
  const get = () => preferences.get<VoiceSettings>(SETTINGS) ?? DEFAULTS;
  return {
    get,
    save(patch: Partial<VoiceSettings>): VoiceSettings {
      const next = { ...get(), ...patch };
      preferences.set(SETTINGS, next);
      return next;
    },
    key(): string | null {
      const stored = preferences.get<string>(ELEVENLABS_KEY);
      return stored ? decrypt(stored) : null;
    },
    hasKey: () => Boolean(preferences.get<string>(ELEVENLABS_KEY)),
    saveKey: (key: string) => preferences.set(ELEVENLABS_KEY, encrypt(key)),
    removeKey: () => preferences.set(ELEVENLABS_KEY, null),
  };
}
