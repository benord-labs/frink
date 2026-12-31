import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type ComponentProps, type ReactElement, useEffect, useState } from 'react';
import { SidePanelDockPortal } from '@/components/SidePanelDock';
import { ResizableSidebar } from '@/components/ui/resizable-sidebar';
import { BotPane, type BotPlace } from '@/features/bot';
import { useSettingsNavigation } from '@/hooks/useSettingsNavigation';
import { openAppAtom } from '@/lib/atoms/agent-navigation-atoms';
import { InsetGlassSidebarShell } from '@/features/sidebar';
import { chatPanelsAtomFamily, sidePanelWidthAtom } from '@/lib/atoms/side-panel-dock';
import {
  BOT_PANE_START,
  botHomeAtom,
  botMoodAtom,
  botPageAtom,
  botPaneViewAtom,
  botShownItemAtom,
  focusMessageBox,
} from '@/lib/bot/bot-chat';
import { useBotHome } from '@/lib/bot/use-bot-home';
import { useBotSettings } from '@/lib/bot/use-bot-settings';
import { useWakeBot } from '@/lib/bot/use-bot-work';
import { trpc } from '@/lib/trpc';
import type { BotFile, BotItem, BotProfile } from '../../../../../shared/types/bot';
import { splitViewChatIdsAtom } from '../../atoms';
import { ImageFullscreen } from '../../ui/ImageFullscreen';
import { BotBrowser } from './BotBrowser';

const REFRESH_MS = 10_000;
const paneWidthAtom = atomWithStorage('bot:pane-width', 362, undefined, { getOnInit: true });

/** Opens what a row under Customize stands for: the thing itself, where Frink keeps it. */
function useOpenPlace(chatId: string): (place: BotPlace) => void {
  const { openSettingsTab, openPlugin } = useSettingsNavigation();
  const openApp = useSetAtom(openAppAtom);
  const setPage = useSetAtom(botPageAtom);
  return (place) => {
    if (place.kind === 'browser') setPage({ chatId, itemId: null });
    else if (place.kind === 'plugins') openSettingsTab('integrations');
    else if (place.connection.kind === 'app') openApp(place.connection.id);
    else openPlugin(place.connection.id);
  };
}

type PaneProps = {
  chatId: string;
  profile: BotProfile;
  className?: string;
  onClose: () => void;
};

function scrollToItem({ id }: BotItem): void {
  document
    .querySelector(`[data-bot-item="${CSS.escape(id)}"]`)
    ?.scrollIntoView({ block: 'center' });
}

/** The pane with everything in it wired to the real thing. */
function Pane({ chatId, profile, className, onClose }: PaneProps) {
  const home = useAtomValue(botHomeAtom);
  const live = { refetchOnMount: 'always', refetchInterval: REFRESH_MS } as const;
  const mood = useAtomValue(botMoodAtom);
  const files = trpc.bot.files.useQuery(undefined, live).data;
  const trails = trpc.bot.pages.useQuery(undefined, live).data;
  const customize = trpc.bot.customize.useQuery(undefined, live).data;
  const settings = useBotSettings();
  const showItem = useSetAtom(botShownItemAtom);
  const showFolder = trpc.external.openInFinder.useMutation();
  const [picture, setPicture] = useState<BotFile | null>(null);
  const openPlace = useOpenPlace(chatId);
  const wake = useWakeBot();

  const openFile = (file: BotFile): void => {
    if (file.kind === 'image' && file.url) setPicture(file);
    else if (file.path) showFolder.mutate(file.path);
  };
  const openItem = (item: BotItem): void => {
    // On a narrow window the pane lies over the chat, which has to show first.
    if (document.querySelector('[data-chat-container]')?.checkVisibility?.() === false) onClose();
    // Drawn even when the messages around it are not loaded.
    showItem(item.id);
    requestAnimationFrame(() => scrollToItem(item));
  };
  return (
    <>
      <BotPane
        profile={profile}
        mood={mood}
        items={home?.items ?? []}
        tasks={home?.tasks ?? []}
        now={Date.now()}
        onOpenItem={openItem}
        onStopTask={settings.stopTask}
        trails={trails}
        files={files ?? []}
        onOpenFile={openFile}
        customize={customize ?? null}
        onOpenPlace={openPlace}
        instructions={settings.instructions}
        onInstructions={settings.changeInstructions}
        facts={home?.facts ?? null}
        onFact={settings.changeFact}
        onForgetFact={settings.forgetFact}
        onRestoreFact={settings.restoreFact}
        onForgetAll={settings.forgetAllFacts}
        replyTimes={settings.replyTimes}
        onReplyTimes={settings.changeReplyTimes}
        always={home?.always ?? []}
        onAskFirst={settings.askFirst}
        onTurnAppOff={settings.turnAppOff}
        onProfile={settings.changeProfile}
        onPoke={wake}
        onClose={onClose}
        className={className}
      />
      {picture?.url && (
        <ImageFullscreen
          images={[{ id: picture.id, filename: picture.name, url: picture.url }]}
          onClose={() => setPicture(null)}
        />
      )}
    </>
  );
}

type DockProps = Pick<
  ComponentProps<typeof ResizableSidebar>,
  'isOpen' | 'onClose' | 'widthAtom' | 'minWidth' | 'children'
>;

/** The place beside the chat, in the window's side panel unless chats are split. */
function Dock(props: DockProps): ReactElement {
  const isSplit = useAtomValue(splitViewChatIdsAtom).length >= 2;
  return (
    <SidePanelDockPortal docked={!isSplit}>
      <ResizableSidebar
        {...props}
        side="right"
        animationDuration={0}
        initialWidth={0}
        exitWidth={0}
        showResizeTooltip
        className="bg-transparent"
      />
    </SidePanelDockPortal>
  );
}

type Props = {
  chatId: string;
  profile: BotProfile;
  isPaneActive: boolean;
  /** One thing at a time: what opens fills the window. */
  isMobile: boolean;
};

/** What stands beside the bot's chat: its pane, or a page it is on. Also keeps the bot up to date for
 * everything else in its chat. */
export function BotSide({ chatId, profile, isPaneActive, isMobile }: Props): ReactElement {
  useBotHome();
  const [{ open }, setPanels] = useAtom(chatPanelsAtomFamily(chatId));
  const [page, setPage] = useAtom(botPageAtom);
  const setView = useSetAtom(botPaneViewAtom);
  const showItem = useSetAtom(botShownItemAtom);
  useEffect(
    () => () => {
      setPage(null);
      setView(BOT_PANE_START);
      showItem(null);
    },
    [setPage, setView, showItem],
  );
  // There the pane hides the chat, so it opens only when asked to.
  useEffect(() => {
    if (isMobile) setPanels({ open: false });
  }, [isMobile, setPanels]);

  const close = (): void => {
    setPanels({ open: false });
    setView(({ tab }) => ({ ...BOT_PANE_START, tab }));
    focusMessageBox(chatId);
  };
  // A row that opened the page takes the keyboard from there.
  const back = (): void => {
    setPage(null);
    focusMessageBox(chatId);
  };
  const browser = page && (
    <BotBrowser key={page.chatId} page={page} isPaneActive={isPaneActive} onBack={back} />
  );

  if (isMobile) {
    if (!open && !page) return <></>;
    return (
      <div className="fixed inset-0 z-40 flex flex-col bg-background">
        {browser || (
          <Pane chatId={chatId} profile={profile} onClose={close} className="rounded-none" />
        )}
      </div>
    );
  }

  if (browser) {
    return (
      <Dock key="page" isOpen onClose={back} widthAtom={sidePanelWidthAtom} minWidth={350}>
        <InsetGlassSidebarShell edge="right" glassClassName="rounded-xl @container/side-panel">
          {browser}
        </InsetGlassSidebarShell>
      </Dock>
    );
  }
  return (
    <Dock key="pane" isOpen={open} onClose={close} widthAtom={paneWidthAtom} minWidth={320}>
      <div className="h-full py-2 pr-2 pl-1 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-6 motion-safe:duration-300">
        <Pane chatId={chatId} profile={profile} onClose={close} />
      </div>
    </Dock>
  );
}
