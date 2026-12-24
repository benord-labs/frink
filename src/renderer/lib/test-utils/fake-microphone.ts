import { vi } from 'vitest';

type Posted = { samples: Float32Array } | { loudness: number };

/** Stands in for the microphone and the audio thread behind it. */
export function installFakeMicrophone() {
  const stop = vi.fn();
  let onEnded = (): void => {};
  let port = { onmessage: (_event: { data: Posted }): void => {} };
  const track = {
    stop,
    readyState: 'live',
    addEventListener: (_event: 'ended', listener: () => void) => (onEnded = listener),
  };
  const stream = { getAudioTracks: () => [track] };
  const microphone = {
    stop,
    getUserMedia: vi.fn(async () => stream),
    /** One block of audio, with how loud it was. */
    hear(loudness = 0.1) {
      port.onmessage({ data: { loudness } });
      port.onmessage({ data: { samples: new Float32Array(1) } });
    },
    unplug() {
      track.readyState = 'ended';
      onEnded();
    },
  };
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = (port = { onmessage: () => {} });
      connect() {}
    },
  );
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      destination = {};
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource = () => ({ connect: () => {} });
      resume = async () => {};
      close = async () => void (this.state = 'closed');
    },
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: microphone.getUserMedia },
  });
  return microphone;
}

/** Types at the caret as a browser does; the test environment has no editing commands. */
export function installFakeTyping(): void {
  Object.assign(document, {
    execCommand(_command: 'insertText', _ui: boolean, text: string) {
      const range = window.getSelection()?.getRangeAt(0);
      if (!range) return false;
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
      return true;
    },
  });
}
