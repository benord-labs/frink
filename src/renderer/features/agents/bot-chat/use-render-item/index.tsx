import { useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { BotWork } from '@/features/bot';
import { botPageAtom, focusMessageBox } from '@/lib/bot/bot-chat';
import { useBotWork } from '@/lib/bot/use-bot-work';
import { useOpenJob } from '@/lib/bot/use-open-job';
import { createBrowserActions } from '@/lib/browser/browser-actions';
import { asksOf } from '../../../../../shared/lib/bot/queue';
import type { BotItem } from '../../../../../shared/types/bot';
import { ImageFullscreen } from '../../ui/ImageFullscreen';

export function useRenderItem(chatId: string, items: BotItem[]) {
  const [picture, setPicture] = useState<BotItem | null>(null);
  const [openedAt] = useState(Date.now);
  const work = useBotWork();
  const openPage = useOpenJob();
  const setPage = useSetAtom(botPageAtom);
  const openProof = ({ proofLink }: BotItem): void => {
    if (!proofLink) return;
    setPage({ chatId, itemId: null });
    createBrowserActions(chatId).openPage(proofLink);
  };
  const viewer = picture?.picture && (
    <ImageFullscreen
      images={[{ id: picture.id, filename: picture.title, url: picture.picture }]}
      onClose={() => setPicture(null)}
    />
  );
  /** The button is gone once it is pressed, so the keyboard goes back to the message box. */
  const thenType =
    <T,>(act: (value: T) => void) =>
    (value: T): void => {
      act(value);
      focusMessageBox(chatId);
    };
  const current = asksOf(items)[0];
  const renderItem = (item: BotItem, folded = false): ReactNode => (
    <BotWork
      item={item}
      isBusy={work.busyId === item.id}
      isLater={asksOf([item]).length > 0 && item.id !== current?.id}
      folded={folded}
      isNew={item.at > openedAt}
      onDecide={thenType(work.decide)}
      onDone={thenType((id) => work.answer(id, 'I’m done'))}
      onStop={thenType(work.stop)}
      onRetry={thenType(work.retry)}
      onOpenPage={openPage}
      onOpenPicture={setPicture}
      onOpenProof={openProof}
    />
  );
  return { renderItem, viewer };
}
