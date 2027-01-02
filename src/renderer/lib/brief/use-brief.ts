import { keepPreviousData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BRIEF_CHANGED, BRIEF_SHOWN, type BriefRow } from '../../../shared/types/brief';
import { trpc } from '../trpc';
import { useBriefAnswers } from './use-brief-answers';

/** The brief and its answers, kept fresh while the panel lives. */
export function useBrief(includeOlder: boolean) {
  const utils = trpc.useUtils();
  const asked = { includeOlder };
  const brief = trpc.brief.get.useQuery(asked, { placeholderData: keepPreviousData });
  const answering = useBriefAnswers();

  useEffect(() => {
    const refresh = () => void utils.brief.invalidate();
    const stopChanged = window.desktopApi.on(BRIEF_CHANGED, refresh);
    const stopShown = window.desktopApi.on(BRIEF_SHOWN, refresh);
    return () => {
      stopChanged();
      stopShown();
    };
  }, [utils]);

  const dismiss = trpc.brief.dismiss.useMutation({
    onMutate: ({ rowKey }) => {
      void utils.brief.get.cancel();
      const without = (rows: BriefRow[]) => rows.filter(({ key }) => key !== rowKey);
      utils.brief.get.setData(
        asked,
        (brief) =>
          brief && {
            ...brief,
            needs: without(brief.needs),
            older: without(brief.older),
            unfinished: without(brief.unfinished),
          },
      );
    },
    onSettled: () => void utils.brief.invalidate(),
  });
  const openTarget = trpc.brief.openTarget.useMutation();

  return { brief, ...answering, dismiss, openTarget };
}
