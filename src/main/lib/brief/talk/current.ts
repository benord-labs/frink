/** How to end the open conversation, or null when there is none. Kept apart from the conversation
 * itself, so the panel can end one without importing it. */
let end: (() => void) | null = null;

export function setTalk(endTalking: (() => void) | null): void {
  end = endTalking;
}

export const isTalking = (): boolean => end !== null;

export function endTalk(): void {
  const ending = end;
  end = null;
  ending?.();
}
