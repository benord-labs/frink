import { atom, useAtomValue } from 'jotai';
import { EXPLAIN_TEXT, type ExplainText } from '../../../../shared/types/explain';
import { appStore } from '../../jotai-store';
import { trpcClient } from '../../trpc';
import type { ExplainAnchor } from './anchor';
import type { ExplainContext } from './context';

const REMEMBERED_TURNS = 6;

export type ExplainTurn = {
  id: string;
  /** The question typed in the panel; null for the first explanation. */
  asked: string | null;
  answer: string;
  status: 'waiting' | 'writing' | 'answered' | 'failed' | 'no-login';
  /** The Claude login that was asked, once main says. */
  login: string | null;
};
type ExplainTarget = {
  chatId: string;
  subChatId: string;
  messageId: string;
  /** The words as they were selected; null for a whole reply. */
  selection: string | null;
  context: ExplainContext;
  anchor: ExplainAnchor;
};
/** The newest turn is last, and there is always one. */
export type Explanation = ExplainTarget & { id: string; turns: ExplainTurn[] };

/** The one explanation this window shows. It is only ever held here. */
const explanationAtom = atom<Explanation | null>(null);

export const useExplanation = () => useAtomValue(explanationAtom, { store: appStore });

/** Starts Claude as the person reaches for Explain, so the first words come sooner. */
export function prepareExplanation(chatId: string): void {
  trpcClient.explain.prepare.mutate({ chatId }).catch(() => {});
}

/** The question main is answering, if any. */
let asking: { id: string; unsubscribe: () => void } | null = null;

function stopAsking(): void {
  if (!asking) return;
  asking.unsubscribe();
  trpcClient.explain.cancel.mutate({ id: asking.id }).catch(() => {});
  asking = null;
}

function ask(open: Explanation, asked: string | null, earlier: ExplainTurn[]): void {
  stopAsking();
  const id = crypto.randomUUID();
  const turn: ExplainTurn = { id, asked, answer: '', status: 'waiting', login: null };
  appStore.set(explanationAtom, { ...open, turns: [...earlier, turn] });

  // Found by its own id, so words that arrive late for an old question change nothing.
  const update = (change: Partial<ExplainTurn>) =>
    appStore.set(
      explanationAtom,
      (now) =>
        now && {
          ...now,
          turns: now.turns.map((turn) => (turn.id === id ? { ...turn, ...change } : turn)),
        },
    );
  const unsubscribe = window.desktopApi.on(EXPLAIN_TEXT, (data) => {
    // SAFETY: main sends only ExplainText on this channel.
    const { id: textId, text } = data as ExplainText;
    if (textId === id) update({ answer: text, status: 'writing' });
  });
  asking = { id, unsubscribe };
  trpcClient.explain.ask
    .mutate({
      id,
      chatId: open.chatId,
      ...open.context,
      explained: earlier.slice(-REMEMBERED_TURNS).map(({ asked, answer }) => ({ asked, answer })),
      followUp: asked,
    })
    .then(
      (result) => {
        if (result.status === 'answered') {
          const { status, text: answer, login } = result;
          update({ status, answer, login });
        } else update(result);
      },
      () => update({ status: 'failed' }),
    )
    .finally(() => {
      unsubscribe();
      if (asking?.id === id) asking = null;
    });
}

export function closeExplanation(): void {
  stopAsking();
  appStore.get(explanationAtom)?.anchor.release();
  appStore.set(explanationAtom, null);
}

/** Closes it when its chat is left or covered. */
export function leaveExplanation(subChatId: string): void {
  if (appStore.get(explanationAtom)?.subChatId === subChatId) closeExplanation();
}

/** Explains a reply, or the words selected in it, in place of anything already explained. */
export function openExplanation(target: ExplainTarget): void {
  ask({ ...target, id: crypto.randomUUID(), turns: [] }, null, []);
}

/** Asks something else, in place of a question that failed. */
export function askFollowUp(question: string): void {
  const open = appStore.get(explanationAtom);
  if (!open) return;
  ask(
    open,
    question,
    open.turns.filter(({ status }) => status === 'answered'),
  );
}

/** Asks the last question again. */
export function tryAgain(): void {
  const open = appStore.get(explanationAtom);
  if (open) ask(open, open.turns.at(-1)?.asked ?? null, open.turns.slice(0, -1));
}
