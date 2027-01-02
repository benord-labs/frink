import { Server } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import type { DevServerTarget } from '../../../../shared/types/browser';
import { takeAddressFocusRequest } from '@/lib/browser/browser-shortcuts';
import { markBrowserPanel } from '@/lib/browser/keys/browser-keys';
import { devServerAddress } from '@/lib/browser/page-labels';
import { BrowserAddressField } from '../BrowserAddressField';

type BrowserEmptyStateProps = {
  chatId: string;
  devServers: DevServerTarget[];
  recentUrls: string[];
  onOpen: (url: string) => void;
  addressRef?: RefObject<HTMLInputElement | null>;
};

function DevServerRow({ server, onOpen }: { server: DevServerTarget; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-foreground/5"
      >
        <Server className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm text-foreground">{devServerAddress(server)}</span>
          <span className="truncate text-xs text-muted-foreground">
            {server.label} · port {server.port}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Before any page exists: an address field and this chat's running dev servers. Costs nothing. */
export function BrowserEmptyState({
  chatId,
  devServers,
  recentUrls,
  onOpen,
  addressRef,
}: BrowserEmptyStateProps) {
  const root = useRef<HTMLDivElement>(null);
  // The browser's keys work here too: one to bring a closed page back, one to open a new one.
  useLayoutEffect(() => {
    if (root.current) markBrowserPanel(root.current, chatId);
  }, [chatId]);
  // Only a key hands this field the keyboard; a panel restored on reload does not.
  useEffect(() => {
    if (takeAddressFocusRequest(chatId)) addressRef?.current?.focus();
  }, [chatId, addressRef]);
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex flex-1 flex-col gap-3 overflow-y-auto p-4 outline-none"
    >
      <h2 className="text-sm font-medium text-foreground">Open a page</h2>
      {/* A row, so the field grows across the panel rather than down it. */}
      <div className="flex">
        <BrowserAddressField
          url=""
          devServers={devServers}
          recentUrls={recentUrls}
          onOpen={onOpen}
          inputRef={addressRef}
        />
      </div>
      {devServers.length > 0 ? (
        <section aria-label="Running dev servers" className="flex flex-col gap-1">
          <h3 className="px-2 text-xs text-muted-foreground">Running in this chat's folder</h3>
          <ul className="flex flex-col">
            {devServers.map((server) => (
              <DevServerRow key={server.url} server={server} onOpen={() => onOpen(server.url)} />
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          Type an address, or ask in the chat to open a page.
        </p>
      )}
    </div>
  );
}
