import { type ReactElement, useRef } from 'react';
import { useReportRecapSeen } from '@/lib/brief/recap/use-recap';
import type { BriefPanelState } from '@/lib/brief/use-brief-panel';
import type { RecapLine } from '../../../../../shared/types/brief/recap';
import { BriefLines } from '../BriefLines';

const SECTIONS = [
  { kind: 'problem', label: 'Hit a problem' },
  { kind: 'done', label: 'Done' },
] as const;

const toRow = ({ key, text, chat, target }: RecapLine) => ({
  key,
  title: text,
  detail: chat,
  target,
});

/** How each chat turned out, problems first. */
export function RecapSection({ panel }: { panel: BriefPanelState }): ReactElement {
  const { recap } = panel.recap;
  const lines = recap?.lines ?? [];
  const end = useRef<HTMLDivElement>(null);
  useReportRecapSeen(recap, end);
  return (
    <>
      {SECTIONS.map(({ kind, label }) => (
        <BriefLines
          key={kind}
          label={label}
          lines={lines.filter((line) => line.kind === kind).map(toRow)}
          onOpen={panel.open}
          playingKey={panel.recap.playingKey}
          isWrapped
        />
      ))}
      <div ref={end} />
    </>
  );
}
