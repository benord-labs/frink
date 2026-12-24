import { splitSentences } from '../../../shared/lib/voice';
import type { SpeakRequest, Voice, VoiceEngine } from '../../../shared/types/voice';
import { decryptToken, encryptToken } from '../credentials/token-crypto';
import { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { createElevenLabs } from './elevenlabs';
import { createLocalVoice } from './local';
import { LOCAL_VOICES } from './local/voices';
import { createVoiceSettings, type Preferences } from './settings';
import { createSpeaker, type Listener, type SaySentence, type Sentences } from './speak';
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
    if (!key) throw new VoiceError('Add your ElevenLabs key in Settings, Voice first.');
    return key;
  }

  /** How a voice says a sentence. A change to the settings waits for the next request. */
  function voiceOf(engine: VoiceEngine): SaySentence {
    const { voices, speed } = settings.get();
    if (engine === 'system') throw new Error('System voices speak in the window itself.');
    if (engine === 'elevenlabs')
      return async (text, signal) =>
        elevenLabs.speak(elevenLabsKey(), { text, voice: voices.elevenlabs, speed }, signal);
    const voice = voices.local ?? LOCAL_VOICES[0].id;
    return async (text, signal) => {
      const files = local.install.installed();
      if (!files)
        throw new VoiceError(
          "Frink's voice is free and downloads once. Get it in Settings, Voice.",
        );
      return local.engine.speak({ text, voice, speed }, files, signal);
    };
  }

  /** The voice Talk uses: ElevenLabs when it is chosen and has a key, otherwise Frink's own. */
  function talkVoice(): VoiceEngine | null {
    if (settings.get().engine === 'elevenlabs' && settings.hasKey()) return 'elevenlabs';
    return local.install.installed() ? 'local' : null;
  }

  return {
    settings,
    install: local.install,
    talkVoice,
    /** Reads a reply while it is still being written. False when no voice is ready. */
    speakReply(id: string, sentences: Sentences, listener: Listener): boolean {
      const engine = talkVoice();
      if (engine) void speaker.speak({ id, sentences }, voiceOf(engine), listener);
      return engine !== null;
    },
    /** Keeps Frink's voice loaded, when Talk uses it, until the returned release is called. */
    keepWarm(): () => void {
      const files = talkVoice() === 'local' && local.install.installed();
      return files ? local.engine.keepWarm(files) : () => undefined;
    },
    async voices(engine: VoiceEngine): Promise<Voice[]> {
      if (engine === 'local') return LOCAL_VOICES;
      if (engine === 'elevenlabs') return elevenLabs.voices(elevenLabsKey());
      return [];
    },
    /** Starts reading; the audio, and any failure after the start, go to `listener`. */
    speak({ id, text }: SpeakRequest, listener: Listener): void {
      const say = voiceOf(settings.get().engine);
      void speaker.speak({ id, sentences: splitSentences(text) }, say, listener);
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
