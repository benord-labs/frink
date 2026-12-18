import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import type { PagePart } from '@/lib/chat-artifacts';
import { mentionChipClass } from '@/lib/mentions/mention-chip-class';
import { cn } from '@/lib/utils';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '../../../../components/ui/hover-card';

type PagePartChipProps = {
  /** The part's handle, shared by the user and the agent: "make 1 match 2". */
  number: number;
  /** What it is in plain words, e.g. `Button “Start free trial”`. */
  label: string;
  /** The detail lines the agent reads, e.g. `Page: …` and `Source: …`. */
  details: string[];
  pictureUrl: string | null;
  onRemove?: () => void;
};

const SHOWN_DETAILS = ['Page: ', 'Source: ', 'Components: '];

/** The detail lines worth showing a person: where the part is, and where it was written. */
function shownDetails(details: string[]): string[] {
  return details.flatMap((line) => {
    const prefix = SHOWN_DETAILS.find((start) => line.startsWith(start));
    return prefix ? [line.slice(prefix.length)] : [];
  });
}

/** A part of a page picked in the browser, as one numbered chip; hovering shows its picture. */
export function PagePartChip({ number, label, details, pictureUrl, onRemove }: PagePartChipProps) {
  const name = `Page part ${number}`;
  return (
    <HoverCard openDelay={300} closeDelay={100}>
      <HoverCardTrigger asChild>
        <span
          tabIndex={0}
          aria-label={`${name}: ${label}`}
          className={cn(mentionChipClass(), 'max-w-56')}
        >
          <span className="grid size-4 shrink-0 place-items-center self-center rounded-full bg-primary/15 text-xs leading-none text-primary tabular-nums">
            {number}
          </span>
          <span>{label}</span>
          {onRemove && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove ${name.toLowerCase()}`}
              title={`Remove ${name.toLowerCase()}`}
              onClick={(event) => {
                event.stopPropagation();
                onRemove();
              }}
              className="-mr-1 size-4 shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </Button>
          )}
        </span>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="flex w-72 flex-col gap-2 p-3">
        {pictureUrl ? (
          <img
            src={pictureUrl}
            alt={label}
            className="max-h-40 w-full rounded-md bg-muted object-contain"
          />
        ) : (
          <p className="text-xs text-muted-foreground">No picture: it was off screen.</p>
        )}
        <p className="text-sm font-medium wrap-break-word">{label}</p>
        {shownDetails(details).map((line) => (
          <p key={line} className="text-xs text-muted-foreground wrap-anywhere">
            {line}
          </p>
        ))}
      </HoverCardContent>
    </HoverCard>
  );
}

type ComposerPart = PagePart<
  { id: string; text: string; sourceMessageId: string },
  ComposerPicture
>;
type ComposerPicture = { id: string; filename: string; url?: string };

/** The composer's page parts; removing one removes its picture with it. */
export function PagePartChips({
  parts,
  onRemove,
}: {
  parts: ComposerPart[];
  onRemove: (ids: { context: string; picture: string | null }) => void;
}) {
  return parts.map(({ context, number, picture }) => {
    const [label = '', ...details] = context.text.split('\n');
    return (
      <PagePartChip
        key={context.id}
        number={number}
        label={label}
        details={details}
        pictureUrl={picture?.url || null}
        onRemove={() => onRemove({ context: context.id, picture: picture?.id ?? null })}
      />
    );
  });
}
