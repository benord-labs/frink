const OFFERED_KEY = 'voice:natural-offered';

/** Whether the person has already been pointed to the natural voice, or picked a voice. */
export const naturalVoiceOffered = (): boolean => localStorage.getItem(OFFERED_KEY) !== null;

export const rememberNaturalVoiceOffer = (): void => localStorage.setItem(OFFERED_KEY, '1');
