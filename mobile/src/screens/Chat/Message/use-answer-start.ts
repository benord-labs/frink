import { useState } from 'react';
import type { MobileActivity, MobileMessage } from '@frink/shared/types/remote/mobile';
import { nextAnswerStart } from './parts';

/** The part a reply's answer starts at, or -1 while it is written. */
export function useAnswerStart(message: MobileMessage, activity: MobileActivity): number {
  const [furthest, setFurthest] = useState(-1);
  const start = nextAnswerStart(furthest, message, activity);
  if (start !== furthest) setFurthest(start);
  return start;
}
