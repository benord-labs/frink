import { useStore } from 'jotai';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { carriesOnSoon } from '../../../../shared/lib/limit-wait';
import { splitViewAtom } from '../../atoms';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { trpc } from '../../trpc';

/** Long enough to read and act on, and no longer: the toast sits over the chat's title. */
const MAX_TOAST_MS = 20_000;

/** Says once, as the window opens, which chats Frink closing cut off, while all of them can still be
 * stopped with one button. Each chat says it for itself too, so those on screen need no toast. */
export function useRestartToast(): void {
  const store = useStore();
  const utils = trpc.useUtils();
  const { data: waits } = trpc.limitWaits.list.useQuery(undefined, {
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { mutate: setArmed } = trpc.limitWaits.setArmed.useMutation({
    onError: (error) => toast.error(error.message),
  });
  const told = useRef(false);
  useEffect(() => {
    if (!waits || told.current) return;
    told.current = true;
    const now = Date.now();
    const cutOff = waits.flatMap(({ chatId, subChatId, restart, resumeAt }) =>
      restart && resumeAt !== null && resumeAt > now && carriesOnSoon(resumeAt, now)
        ? [{ chatId, subChatId, resumeAt }]
        : [],
    );
    const { chatIds: panes } = store.get(splitViewAtom);
    // Split view leaves the selected chat as it was, so there only its panes say what is on screen.
    const onScreen = panes.length >= 2 ? panes : [store.get(selectedAgentChatIdAtom)];
    if (cutOff.every(({ chatId }) => onScreen.includes(chatId))) return;
    const said =
      cutOff.length === 1
        ? '1 chat was cut off when Frink closed. It carries on in about a minute.'
        : `${cutOff.length} chats were cut off when Frink closed. They carry on in about a minute.`;
    const endsAt = Math.min(...cutOff.map(({ resumeAt }) => resumeAt));
    const id = toast(said, {
      duration: MAX_TOAST_MS,
      // The bottom, where toasts usually go, would cover the open chat's send button all that time.
      position: 'top-center',
      action: {
        label: "Don't carry on",
        onClick: () => {
          // Read now: a chat may have started since, and then have a usage-limit wait of its own.
          const left = (utils.limitWaits.list.getData() ?? []).filter(
            ({ subChatId, restart }) =>
              restart && cutOff.some((chat) => chat.subChatId === subChatId),
          );
          for (const { subChatId, state } of left) {
            if (state === 'waiting') setArmed({ subChatId, armed: false });
          }
          const gone = cutOff.length - left.length;
          if (gone === 1) toast('1 chat was no longer waiting. Open it if you want to stop it.');
          if (gone > 1)
            toast(`${gone} chats were no longer waiting. Open them if you want to stop them.`);
        },
      },
    });
    // The toast's own timer stops while the window is hidden, but the chats carry on regardless.
    setTimeout(() => toast.dismiss(id), endsAt - now);
  }, [waits, setArmed, utils, store]);
}
