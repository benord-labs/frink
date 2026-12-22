import type { ReactElement } from 'react';
import type { BriefLine } from '../../../../../shared/types/brief';
import type { TrayTarget } from '../../../../../shared/types/tray';

type BriefLinesProps = {
  label: string;
  lines: BriefLine[];
  onOpen: (target: TrayTarget) => void;
};

/** A quiet section of the brief: things to know, none of them waiting for an answer. */
export function BriefLines({ label, lines, onOpen }: BriefLinesProps): ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2 className="px-3 pt-3 pb-1 text-xs text-muted-foreground">{label}</h2>
      <ul>
        {lines.map(({ key, title, detail, target }) => {
          const text = (
            <>
              <span className="block truncate">{title}</span>
              {detail && (
                <span className="block truncate text-xs text-muted-foreground">{detail}</span>
              )}
            </>
          );
          return (
            <li key={key} className="text-sm">
              {target ? (
                <button
                  type="button"
                  onClick={() => onOpen(target)}
                  className="block w-full rounded-[10px] px-3 py-1.5 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {text}
                </button>
              ) : (
                <div className="px-3 py-1.5">{text}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
