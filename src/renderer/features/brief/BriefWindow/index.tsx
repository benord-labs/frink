import { Activity, type ReactElement, useEffect, useState } from 'react';
import { getUrlParam } from '@/lib/utils/url-params';
import { BRIEF_SHOWN, type BriefShown, type BriefView } from '../../../../shared/types/brief';
import { BriefPanel } from '../BriefPanel';
import { TalkPanel } from '../TalkPanel';

/** The one floating panel: what needs the person, or the conversation about it. */
export function BriefWindow(): ReactElement {
  const [view, setView] = useState<BriefView>(() =>
    getUrlParam('view') === 'talk' ? 'talk' : 'brief',
  );
  useEffect(
    () =>
      window.desktopApi.on(BRIEF_SHOWN, (data) => {
        // SAFETY: main sends only BriefShown on this channel.
        setView((data as BriefShown).view);
      }),
    [],
  );
  return (
    <>
      {/* Kept while hidden, so words typed for a chat are still there afterwards. */}
      <Activity mode={view === 'brief' ? 'visible' : 'hidden'}>
        <BriefPanel />
      </Activity>
      {view === 'talk' && <TalkPanel />}
    </>
  );
}
