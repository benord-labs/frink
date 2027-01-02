import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import { toast } from 'sonner';
import type { HandOver, HandOverKind } from '../../../shared/types/hand-over';
import { leaveFlowEditorAtom } from '../../lib/atoms/agent-navigation-atoms';
import { useHandOvers } from '../../lib/browser/hand-over/use-hand-overs';
import { showChatBrowser } from '../../lib/browser/links/open-in-chat-browser';
import { appStore } from '../../lib/jotai-store';
import { trpc } from '../../lib/trpc';
import {
  CanvasDialogBody,
  CanvasDialogContent,
  CanvasDialogFooter,
  CanvasDialogHeader,
  Dialog,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';

const TODO: Readonly<Record<HandOverKind, string>> = {
  payment: 'Check the total, type your card details and pay on the page yourself.',
  details: 'Type the private details on the page and send the form yourself.',
  sign_in: 'Sign in on the page yourself.',
};

function Ask({ turn }: { turn: HandOver }): ReactElement {
  const { id, chatId, kind, askedBy, host, isLocal } = turn;
  const fail = (error: { message: string }) => void toast.error(error.message);
  const show = (inChat: string) => {
    // It covers the chat. Unsaved edits are kept as a draft.
    appStore.set(leaveFlowEditorAtom);
    showChatBrowser(inChat);
  };
  const open = trpc.handOvers.open.useMutation({ onSuccess: show, onError: fail });
  const decline = trpc.handOvers.decline.useMutation({ onError: fail });
  const isBusy = open.isPending || decline.isPending;
  const notNow = () => decline.mutate({ chatId });
  return (
    <CanvasDialogContent
      showCloseButton={false}
      onInteractOutside={(event) => event.preventDefault()}
      onEscapeKeyDown={notNow}
    >
      <CanvasDialogHeader className="space-y-2">
        <DialogTitle className="break-all">Your turn on {host}</DialogTitle>
        <DialogDescription>
          {askedBy} got this far and needs you for the rest. {TODO[kind]}
        </DialogDescription>
      </CanvasDialogHeader>
      <CanvasDialogBody className="space-y-3 text-sm">
        <p>
          {askedBy} can&apos;t see or use the page until you press <strong>I&apos;m done</strong>{' '}
          under it.
        </p>
        {isLocal ? (
          <p role="alert" className="text-warning">
            This page runs on your computer, so an AI may have built it. Use test details, not real
            ones.
          </p>
        ) : null}
      </CanvasDialogBody>
      <CanvasDialogFooter>
        <Button type="button" size="sm" variant="ghost" disabled={isBusy} onClick={notNow}>
          Not now
        </Button>
        <Button type="button" size="sm" disabled={isBusy} onClick={() => open.mutate({ id })}>
          Go to the page
        </Button>
      </CanvasDialogFooter>
    </CanvasDialogContent>
  );
}

/** Asks the owner to go to a page where it is their turn, over whatever Frink shows. One at a time. */
export function HandOverPrompt(): ReactElement | null {
  const turn = useHandOvers().find(({ isOpened }) => !isOpened);
  if (!turn) return null;
  return (
    <Dialog open>
      <Ask key={turn.id} turn={turn} />
    </Dialog>
  );
}
