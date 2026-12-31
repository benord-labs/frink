import { Brain, Globe, History, MessageCircle, PenLine, Smartphone, Volume2 } from 'lucide-react';
import { useAtomValue } from 'jotai';
import { type ReactElement, useEffect, useRef } from 'react';
import { REPLY_WORDS } from '../../../../../shared/lib/bot/replies';
import type {
  BotConnection,
  BotCustomize as BotCustomizeData,
} from '../../../../../shared/types/bot';
import { AppIcon } from '@/components/AppIcon';
import { BRAND_TILE_RIM_STYLE, ProviderIcon } from '@/components/ProviderIcon';
import { activeOverlayAtom } from '@/lib/atoms/agent-navigation-atoms';
import type { BotSlide } from '@/lib/bot/bot-chat';
import { BotRow } from '../BotRow';

const ICON_CLASS = 'size-5';

/** What a row leads to, outside the pane. */
export type BotPlace =
  | { kind: 'browser' }
  | { kind: 'plugins' }
  | { kind: 'connection'; connection: BotConnection };

export type BotCustomizeProps = {
  /** Every connection given gets a row. Null until known: only what makes it yours shows. */
  customize: BotCustomizeData | null;
  /** Shows, connects or disconnects it. */
  onOpenPlace: (place: BotPlace) => void;
};

function FaceIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className={ICON_CLASS}
      aria-hidden
    >
      <path d="M12 2.5c5.8 0 9.5 4 9.5 9.6 0 5.4-4 9.4-9.5 9.4s-9.5-4-9.5-9.4c0-5.6 3.7-9.6 9.5-9.6z" />
      <path d="M9.3 10.5v2M14.7 10.5v2" />
    </svg>
  );
}

function ConnectionIcon({ connection: { kind, id, icon } }: { connection: BotConnection }) {
  if (kind === 'app') return <AppIcon icon={icon} className={ICON_CLASS} />;
  return (
    <span className="grid size-5 place-items-center rounded-md" style={BRAND_TILE_RIM_STYLE}>
      <ProviderIcon providerId={icon ?? id} appearance="tile" className="size-3.5" />
    </span>
  );
}

/** How many sites it is signed in to; nothing when that is none or unknown. */
function sitesWord(count: number | null): string | undefined {
  if (!count) return undefined;
  return count === 1 ? '1 site' : `${count} sites`;
}

type ConnectionRowProps = { connection: BotConnection; onPress: (id: string) => void } & Pick<
  BotCustomizeProps,
  'onOpenPlace'
>;

function ConnectionRow({ connection, onPress, onOpenPlace }: ConnectionRowProps) {
  const { id, name, connected } = connection;
  return (
    <BotRow
      id={id}
      icon={<ConnectionIcon connection={connection} />}
      label={name}
      quiet={connected ? 'Connected' : undefined}
      link={connected ? undefined : 'Connect'}
      onClick={() => {
        onPress(id);
        onOpenPlace({ kind: 'connection', connection });
      }}
    />
  );
}

/** Brings the keyboard back to the row that was pressed last, once what it opened is closed again. */
function useReturnToRow(row: string | null) {
  const rows = useRef<HTMLDivElement>(null);
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  useEffect(() => {
    if (isCovered || row === null) return;
    rows.current?.querySelector<HTMLElement>(`[data-bot-row="${CSS.escape(row)}"]`)?.focus();
  }, [isCovered, row]);
  return rows;
}

type Props = BotCustomizeProps & {
  /** The row they pressed last. */
  row: string | null;
  onRow: (row: string) => void;
  onSlide: (slide: BotSlide) => void;
};

/** The connections not among the first few. */
export function BotMore({ customize, onOpenPlace, row, onRow }: Omit<Props, 'onSlide'>) {
  const rows = useReturnToRow(row);
  return (
    <div ref={rows}>
      {customize?.more.map((connection) => (
        <ConnectionRow
          key={connection.id}
          connection={connection}
          onPress={onRow}
          onOpenPlace={onOpenPlace}
        />
      ))}
    </div>
  );
}

/** What it has to work with, and what makes it yours. */
export function BotCustomize({ customize, onOpenPlace, row, onRow, onSlide }: Props): ReactElement {
  const rows = useReturnToRow(row);
  const open = (kind: 'browser' | 'plugins'): void => {
    onRow(kind);
    onOpenPlace({ kind });
  };
  return (
    <div ref={rows} className="space-y-[26px]">
      {customize && (
        <div>
          <BotRow
            id="browser"
            icon={<Globe className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
            label="Browser"
            quiet={sitesWord(customize.signedInSites)}
            onClick={() => open('browser')}
          />
          <BotRow
            id="history"
            icon={<History className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
            label="Browser history"
            onClick={() => onSlide('history')}
          />
          {customize.connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              connection={connection}
              onPress={onRow}
              onOpenPlace={onOpenPlace}
            />
          ))}
          {customize.more.length > 0 ? (
            <BotRow
              id="more"
              icon={null}
              label="Show more"
              isMuted
              onClick={() => onSlide('more')}
            />
          ) : (
            <BotRow
              id="plugins"
              icon={null}
              label="Connect an app"
              isMuted
              onClick={() => open('plugins')}
            />
          )}
        </div>
      )}
      <div>
        <BotRow
          id="character"
          icon={<FaceIcon />}
          label="Character"
          onClick={() => onSlide('character')}
        />
        <BotRow
          id="instructions"
          icon={<PenLine className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
          label="Instructions"
          onClick={() => onSlide('instructions')}
        />
        <BotRow
          id="memory"
          icon={<Brain className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
          label="Memory"
          onClick={() => onSlide('memory')}
        />
        <BotRow
          id="replies"
          icon={<MessageCircle className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
          label={REPLY_WORDS.title}
          onClick={() => onSlide('replies')}
        />
        {customize && (
          <>
            <BotRow
              id="voice"
              icon={<Volume2 className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
              label="Voice"
              link={customize.voiceReady ? undefined : 'Set up'}
              onClick={() => onSlide('voice')}
            />
            <BotRow
              id="phone"
              icon={<Smartphone className={ICON_CLASS} strokeWidth={1.75} aria-hidden />}
              label="Phone"
              quiet={customize.phonePaired ? 'Connected' : undefined}
              link={customize.phonePaired ? undefined : 'Connect'}
              onClick={() => onSlide('phone')}
            />
          </>
        )}
      </div>
    </div>
  );
}
