import { type RefObject, useEffect } from 'react';
import { BRIEF_SHOWN, type Brief } from '../../../../shared/types/brief';
import type { Recap } from '../../../../shared/types/brief/recap';
import { watchSeen } from '../../agent-chat/seen/watch-seen';
import { trpc, trpcClient } from '../../trpc';

const NOTHING_NEW = 'Nothing new since you last looked.';
const NOT_READY = 'Could not catch you up. Try again.';

export type RecapState = ReturnType<typeof useRecap>;

/** Asking for a catch-up. */
export function useRecap(brief: Brief | undefined) {
  const recap = brief?.recap ?? null;
  const { isAsking, ...request } = useCatchUp();
  const isWriting = isAsking || recap?.writing === true;
  return {
    ...request,
    recap,
    note: recap ? null : request.note,
    isWriting,
    /** With nothing new, asking brings the last recap back. */
    canCatchUp: brief !== undefined && !recap && !isWriting,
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
