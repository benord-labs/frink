/** Speech being played, whichever voice makes it. */
export type Playback = {
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setSpeed: (speed: number) => void;
};

export type PlaybackEvents = {
  onStart: () => void;
  /** The sentence at this place in the text is being heard. */
  onSentence: (index: number) => void;
  onFinish: () => void;
  onError: (message: string) => void;
};
