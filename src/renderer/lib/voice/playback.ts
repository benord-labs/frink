/** Speech being played, whichever voice makes it. */
export type Playback = {
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setSpeed: (speed: number) => void;
};

export type PlaybackEvents = {
  onStart: () => void;
  onFinish: () => void;
  onError: (message: string) => void;
};
