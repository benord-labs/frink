import type { SpeakRequest, Voice, VoiceEngine } from '../../../shared/types/voice';
import { decryptToken, encryptToken } from '../credentials/token-crypto';
import { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { createElevenLabs } from './elevenlabs';
import { createLocalVoice } from './local';
import { LOCAL_VOICES } from './local/voices';
import { createVoiceSettings, type Preferences } from './settings';
import { createSpeaker, type Listener, type SaySentence } from './speak';
import { VoiceError } from './speech';

type VoiceDeps = {
  settings: ReturnType<typeof createVoiceSettings>;
  local: Pick<ReturnType<typeof createLocalVoice>, 'install' | 'engine'>;
  elevenLabs: ReturnType<typeof createElevenLabs>;
};

export function createVoiceService({ settings, local, elevenLabs }: VoiceDeps) {
  const speaker = createSpeaker();

  function elevenLabsKey(): string {
    const key = settings.key();
    if (!key)
      throw new VoiceError(
        'Choose a voice first: ElevenLabs with your own key, or a free one on this computer.',
      );
    return key;
  }

  /** How the chosen voice says a sentence. A change to the settings waits for the next request. */
  function chosenVoice(): SaySentence {
    const { engine, voices, speed } = settings.get();
    if (engine === 'system') throw new Error('System voices speak in the window itself.');
    if (engine === 'elevenlabs')
      return async (text, signal) =>
        elevenLabs.speak(elevenLabsKey(), { text, voice: voices.elevenlabs, speed }, signal);
    const voice = voices.local ?? LOCAL_VOICES[0].id;
    return async (text, signal) => {
      const files = local.install.installed();
      if (!files) throw new VoiceError('Download the voice in Settings, Voice first.');
      return local.engine.speak({ text, voice, speed }, files, signal);
    };
  }

  return {
    settings,
    install: local.install,
    async voices(engine: VoiceEngine): Promise<Voice[]> {
      if (engine === 'local') return LOCAL_VOICES;
      if (engine === 'elevenlabs') return elevenLabs.voices(elevenLabsKey());
      return [];
    },
    /** Starts reading; the audio, and any failure after the start, go to `listener`. */
    speak(request: SpeakRequest, listener: Listener): void {
      void speaker.speak(request, chosenVoice(), listener);
    },
    stop: speaker.stop,
    async removeLocal() {
      speaker.stop();
      await local.engine.stop();
      return local.install.remove();
    },
  };
}

let service: ReturnType<typeof createVoiceService> | null = null;

/** Made on first use, because it looks at this computer and its files. */
export function getVoiceService() {
  const preferences: Preferences = {
    get: (key) => getPreference(getDatabase(), key),
    set: (key, value) => setPreference(getDatabase(), key, value),
  };
  service ??= createVoiceService({
    settings: createVoiceSettings(preferences, { encrypt: encryptToken, decrypt: decryptToken }),
    local: createLocalVoice(),
    elevenLabs: createElevenLabs(),
  });
  return service;
}
