import { Button } from '@benord-labs/frink-primitives';
import { useRef } from 'react';
import {
  Check,
  Copy,
  Ellipsis,
  Eraser,
  ExternalLink,
  type LucideIcon,
  Plus,
  RotateCcw,
  Search,
  SquareCode,
  TextSearch,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BROWSER_VIEWPORT_PRESET_IDS,
  BROWSER_VIEWPORT_PRESETS,
  viewportPresetId,
} from '../../../../shared/lib/browser/viewport-presets';
import {
  BROWSER_ZOOM_LIMITS,
  type BrowserPageState,
  type EmulationPatch,
  type EmulationState,
} from '../../../../shared/types/browser';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import { type BrowserKeyCommand, browserKeyLabel } from '@/lib/browser/keys/browser-keys';
import { MAX_BROWSER_PAGES } from '@/lib/browser/page-labels';

type BrowserMenuProps = {
  page: BrowserPageState;
  pageCount: number;
  /** A page closed in this chat can be opened again. */
  canReopen?: boolean;
  emulation: EmulationState;
  actions: BrowserActions;
  onFind: () => void;
};

type ChoiceProps = { label: string; selected: boolean; onSelect: () => void };

function Choice({ label, selected, onSelect }: ChoiceProps) {
  return (
    <DropdownMenuItem onSelect={onSelect} className="text-xs">
      <Check className={selected ? 'size-4' : 'size-4 opacity-0'} aria-hidden />
      {label}
    </DropdownMenuItem>
  );
}

type ActionProps = {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Shows the key that does the same. */
  command?: BrowserKeyCommand;
};

function Action({ icon: Icon, label, onSelect, disabled, command }: ActionProps) {
  return (
    <DropdownMenuItem onSelect={onSelect} disabled={disabled} className="text-xs">
      <Icon className="size-4" aria-hidden />
      {label}
      {command && (
        <Kbd className="ml-auto" aria-hidden>
          {browserKeyLabel(command)}
        </Kbd>
      )}
    </DropdownMenuItem>
  );
}

const APPEARANCE: ReadonlyArray<{ label: string; value: EmulationPatch['colorScheme'] }> = [
  { label: 'System', value: 'reset' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
];

type ZoomSectionProps = { page: BrowserPageState; actions: BrowserActions };

/** The page's own zoom; Cmd/Ctrl +, - and 0 inside the page do the same. */
function ZoomSection({ page, actions }: ZoomSectionProps) {
  const zoom = page.zoomFactor ?? 1;
  return (
    <>
      <DropdownMenuLabel className="text-xs">Zoom · {Math.round(zoom * 100)}%</DropdownMenuLabel>
      <Action
        icon={ZoomIn}
        label="Zoom in"
        disabled={zoom >= BROWSER_ZOOM_LIMITS.max}
        onSelect={() => actions.zoom(page.pageId, 'in')}
      />
      <Action
        icon={ZoomOut}
        label="Zoom out"
        disabled={zoom <= BROWSER_ZOOM_LIMITS.min}
        onSelect={() => actions.zoom(page.pageId, 'out')}
      />
      <Action
        icon={Search}
        label="Actual size"
        disabled={zoom === 1}
        onSelect={() => actions.zoom(page.pageId, 'reset')}
      />
      <DropdownMenuSeparator />
    </>
  );
}

/** The rarer page controls: new page, screen size, appearance, zoom and the page's own tools. */
export function BrowserMenu({
  page,
  pageCount,
  canReopen = false,
  emulation,
  actions,
  onFind,
}: BrowserMenuProps) {
  /** What gives a field the keyboard waits, as a closing menu hands it back to its button. */
  const afterClose = useRef<(() => void) | null>(null);
  const web = page.url.startsWith('http');
  const viewport = emulation.viewport ? viewportPresetId(emulation.viewport) : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="More browser options"
          className="h-6 w-6 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
        >
          <Ellipsis className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-56"
        onCloseAutoFocus={(event) => {
          if (!afterClose.current) return;
          event.preventDefault();
          afterClose.current();
          afterClose.current = null;
        }}
      >
        <Action
          icon={Plus}
          command="new-page"
          label={pageCount >= MAX_BROWSER_PAGES ? 'New page (closes an old one)' : 'New page'}
          onSelect={() => {
            afterClose.current = actions.openPage;
          }}
        />
        <Action
          icon={RotateCcw}
          command="reopen-page"
          label="Reopen closed page"
          disabled={!canReopen}
          onSelect={() => actions.reopenPage()}
        />
        <Action
          icon={TextSearch}
          command="find"
          label="Find on this page"
          onSelect={() => {
            afterClose.current = onFind;
          }}
        />
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">Screen size</DropdownMenuLabel>
        <Choice
          label="Fit the panel"
          selected={!emulation.viewport}
          onSelect={() => actions.emulate({ viewport: 'reset' })}
        />
        {BROWSER_VIEWPORT_PRESET_IDS.map((id) => (
          <Choice
            key={id}
            label={BROWSER_VIEWPORT_PRESETS[id].label}
            selected={viewport === id}
            onSelect={() => actions.emulate({ viewport: id })}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">Appearance</DropdownMenuLabel>
        {APPEARANCE.map(({ label, value }) => (
          <Choice
            key={label}
            label={label}
            selected={(emulation.colorScheme ?? 'reset') === value}
            onSelect={() => actions.emulate({ colorScheme: value })}
          />
        ))}
        <DropdownMenuSeparator />
        <ZoomSection page={page} actions={actions} />
        <Action
          icon={ExternalLink}
          label="Open in your browser"
          disabled={!web}
          onSelect={() => actions.openExternal(page.pageId)}
        />
        <Action
          icon={Copy}
          label="Copy address"
          disabled={!web}
          onSelect={() => actions.copyUrl(page.url)}
        />
        <Action
          icon={Eraser}
          label="Clear this site's data"
          disabled={!web}
          onSelect={() => actions.clearSiteData(page.pageId)}
        />
        <Action
          icon={SquareCode}
          label="Developer tools"
          onSelect={() => actions.openDevTools(page.pageId)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
