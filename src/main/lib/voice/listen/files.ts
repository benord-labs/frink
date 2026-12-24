import { type Engine, engineFor, type Host, type PinnedFile } from '../local/files';

const MODELS =
  'https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6746e8cdff91c04c61290d52d6b115f07b61c6ff';

/** Writes down what is said, in 25 European languages. */
export const WORDS: PinnedFile = {
  url: `${MODELS}/Parakeet-TDT-0.6B-v3-GGUF/parakeet-tdt-0.6b-v3-q8_0.gguf`,
  size: 915_735_472,
  sha256: '50d4acd0c99b71cd16a8521c3ffc14aa95fc7363b85df8e7cb5dae0c6c5c1b06',
};

/** Hears when speech starts and stops. */
export const ACTIVITY: PinnedFile = {
  url: `${MODELS}/FireRedVAD-GGUF/firered-stream-vad-f32.gguf`,
  size: 2_285_056,
  sha256: 'c77073c4bebd112a794ec10e71a70e0f74c78ffbe928f4dd79ce17bc19cf8e6a',
};

/** Tells a finished thought from a pause in the middle of one. */
export const TURN: PinnedFile = {
  url: `${MODELS}/Smart-Turn-v3-GGUF/smart-turn-v3.2-f32.gguf`,
  size: 32_014_304,
  sha256: 'dbd3fde8c39271b201c950d43f027318a3ec650292e40cecc37a29f82abc1e88',
};

type ListeningFiles = { engine: Engine; files: PinnedFile[] };

/** The files listening needs on this computer, or why it cannot run on it. */
export function listeningFilesFor(host: Host): ListeningFiles | { reason: string } {
  const engine = engineFor(host, 'dictation');
  return 'reason' in engine ? engine : { engine, files: [ACTIVITY, TURN, WORDS] };
}
