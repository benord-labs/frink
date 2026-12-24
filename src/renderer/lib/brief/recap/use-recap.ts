import { type RefObject, useEffect, useState } from 'react';
import {
  BRIEF_HIDDEN,
  BRIEF_SHOWN,
  type Brief,
  type BriefRow,
} from '../../../../shared/types/brief';
import type { Recap } from '../../../../shared/types/brief/recap';
import { watchSeen } from '../../agent-chat/seen/watch-seen';
import { trpc, trpcClient } from '../../trpc';
import { startReading, stopReading, togglePause, useReading } from '../../voice/read-aloud';
import type { BriefHeadline } from '../brief-text';
import { keyAt, type RecapScript, recapScript } from './recap-script';

const READING_ID = 'brief-recap';
const NOTHING_NEW = 'Nothing new since you last looked.';
const NOT_READY = 'Could not catch you up. Try again.';

export type RecapState = ReturnType<typeof useRecap>;

type RecapInput = {
  brief: Brief | undefined;
  headline: BriefHeadline | undefined;
  /** The rows still waiting for an answer. */
  needs: BriefRow[];
  /** The panel shows something else, so there is nothing to follow or stop the voice with. */
  isCovered: boolean;
};

/** Asking for a catch-up, and reading it aloud line by line. */
export function useRecap({ brief, headline, needs, isCovered }: RecapInput) {
  const recap = brief?.recap ?? null;
  const voice = useRecapVoice(isCovered);
  const { isAsking, failure, ...request } = useCatchUp();
  const isWriting = isAsking || recap?.writing === true;

  function play() {
    if (!brief || !recap || !headline) return;
    const { lead, rest } = headline;
    const { lines } = recap;
    voice.read(recapScript({ headline: `${lead} ${rest}`, needs, lines, working: brief.working }));
  }

  return {
    ...voice,
    ...request,
    recap,
    note: recap ? null : request.note,
    isWriting,
    /** With nothing new, asking brings the last recap back. */
    canCatchUp: brief !== undefined && !recap && !isWriting,
    failure: voice.failure ?? failure,
    /** The voice could not read it, which is put right in Settings. */
    isVoiceFailure: voice.failure !== null,
    play,
  };
}

/** Tells main when the person has seen a finished recap, once `end`, its last part, is on screen. */
export function useReportRecapSeen(recap: Recap | null, end: RefObject<HTMLElement | null>): void {
  const id = recap && !recap.writing ? recap.id : null;
  useEffect(() => {
    if (!id || !end.current) return;
    let stop = () => {};
    const observer = new IntersectionObserver(([entry]) => {
      stop();
      stop = entry.isIntersecting
        ? watchSeen(() => void trpcClient.brief.recapSeen.mutate({ id }).catch(() => undefined))
        : () => {};
    });
    observer.observe(end.current);
    return () => {
      observer.disconnect();
      stop();
    };
  }, [id, end]);
}

function useCatchUp() {
  const utils = trpc.useUtils();
  const { mutate, reset, isPending, isError, data } = trpc.brief.catchUp.useMutation({
    onSettled: () => utils.brief.get.invalidate(),
  });
  useEffect(() => window.desktopApi.on(BRIEF_SHOWN, reset), [reset]);
  return {
    catchUp: () => mutate(),
    isAsking: isPending,
    failure: isError ? NOT_READY : null,
    clearFailure: reset,
    note: data === null ? NOTHING_NEW : null,
  };
}

function useRecapVoice(isCovered: boolean) {
  const reading = useReading(READING_ID);
  // Taken when Play is pressed, so a chat that changes meanwhile never moves the highlight.
  const [script, setScript] = useState<RecapScript | null>(null);

  useEffect(() => window.desktopApi.on(BRIEF_HIDDEN, stopReading), []);
  useEffect(() => stopReading, []);
  useEffect(() => {
    if (isCovered) stopReading();
  }, [isCovered]);

  function read(next: RecapScript) {
    setScript(next);
    startReading({ messageId: READING_ID, subChatId: null }, next.text);
  }

  const heard = reading?.status === 'failed' ? null : reading;
  return {
    read,
    togglePause,
    stop: stopReading,
    isReading: heard !== null,
    isLoading: heard?.status === 'loading',
    isPaused: heard?.status === 'paused',
    /** The row being heard. */
    playingKey: script && heard && keyAt(script, heard.sentence),
    failure: reading?.status === 'failed' ? reading.error : null,
  };
}
