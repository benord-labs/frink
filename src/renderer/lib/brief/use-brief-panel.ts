import { useEffect, useState } from 'react';
import type { BriefAnswer, BriefRow } from '../../../shared/types/brief';
import type { TrayTarget } from '../../../shared/types/tray';
import { useRecap } from './recap/use-recap';
import { useBrief } from './use-brief';
import { useBriefRows } from './use-brief-rows';
import { useShowing } from './use-brief-window';
import { useLook } from './use-look';
import { useRowSelection } from './use-row-selection';
import { useTypedAnswer } from './use-typed-answer';

export type BriefPanelState = ReturnType<typeof useBriefPanel>;

/** The panel's state: which row is open, the words typed for each row, and what was sent. */
export function useBriefPanel() {
  const { shownAt, showOlder, setShowOlder } = useShowing();
  const { brief: query, answers, send, undo, dismiss, openTarget } = useBrief(showOlder);
  const brief = query.data;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [returned, setReturned] = useState<string[]>([]);

  const shown = useBriefRows({ brief, answers, drafts, shownAt, showOlder });
  const { rows, unfinished, waiting, answerOf } = shown;
  const selection = useRowSelection(waiting);
  const { selected, option, select } = selection;
  const look = useLook(selection.picked, shownAt);
  const recap = useRecap({
    brief,
    headline: shown.headline,
    needs: shown.waitingNeeds,
    isCovered: look.picture !== null,
  });
  const openKey = selected?.key ?? '';
  const draft = drafts[openKey] ?? '';
  const sendTo = (row: BriefRow, text: string) =>
    send.mutate({ rowKey: row.key, reply: row.reply, text });
  const typed = useTypedAnswer({
    openKey,
    waiting,
    drafts,
    setDrafts,
    select,
    send: sendTo,
    catchUp: recap.catchUp,
  });
  const { setDraft } = typed;
  // During render, so the panel never counts as done, and hides, before the words are back.
  const refused = [...answerOf.values()].find(
    ({ id, state }) => state === 'refused' && !returned.includes(id),
  );
  if (refused) {
    setReturned([...returned, refused.id]);
    giveBack(refused);
  }
  const held = [...answerOf.values()].filter(({ state }) => state === 'held');
  const isPending =
    look.isPending ||
    recap.isReading ||
    held.length > 0 ||
    waiting.some(({ key }) => drafts[key]?.trim()) ||
    unfinished.some(({ key }) => answerOf.get(key)?.state === 'refused');

  /** The words go back to the row they were for, ready to change and send again. */
  function giveBack({ rowKey, text }: BriefAnswer) {
    // Nobody typed the words sent about unfinished work, so there are none to give back.
    if (unfinished.some(({ key }) => key === rowKey)) return;
    setDrafts((current) => (current[rowKey]?.trim() ? current : { ...current, [rowKey]: text }));
    if (!draft.trim()) select(rowKey);
  }

  function sendAnswer(row: BriefRow, text: string) {
    sendTo(row, text);
    setDraft(row.key, '');
    const index = waiting.indexOf(row);
    select((waiting[index + 1] ?? waiting[0]).key);
  }

  /** Asks the chat that left this work to finish it, leaving the open question open. */
  function askToFinish(row: BriefRow) {
    sendTo(row, row.options[0]);
  }

  /** Sends the typed words to whichever rows they are for, or the highlighted answer when nothing
   * is typed. */
  function submit() {
    const words = draft.trim();
    if (typed.takeTyped(words) || !selected) return;
    if (selected.kind === 'review') return open(selected.target);
    const text = words || selected.options[option];
    if (text) sendAnswer(selected, text);
  }

  function undoAnswer(answer: BriefAnswer) {
    const suggested = rows.find(({ key }) => key === answer.rowKey)?.options.includes(answer.text);
    undo.mutate(
      { id: answer.id },
      {
        // Null when it had already gone; the row then says it was sent.
        onSuccess: (undone) => {
          if (!undone) return;
          if (suggested) select(undone.rowKey);
          else giveBack(undone);
        },
      },
    );
  }

  /** Takes back whatever was sent last. True when there was something to take back. */
  function undoLast(): boolean {
    const answer = held.at(-1);
    const picture = look.lastHeld;
    if (picture && picture.sendsAt > (answer?.sendsAt ?? 0)) look.undo(picture);
    else if (answer?.id) undoAnswer(answer);
    else return false;
    return true;
  }

  function dismissRow(row: BriefRow) {
    setDraft(row.key, '');
    shown.forget(row);
    dismiss.mutate({ rowKey: row.key, reply: row.reply });
  }

  function open(target: TrayTarget) {
    openTarget.mutate(target);
    window.desktopApi.brief.hide();
  }

  // While something is pending, clicking away must not hide the panel.
  useEffect(() => window.desktopApi.brief.setPending(isPending), [isPending]);

  return {
    query,
    ...shown,
    showOlder: () => setShowOlder(true),
    lastAnswer: [...answerOf.values()].at(-1) ?? null,
    look,
    recap,
    undoLast,
    ...selection,
    draft,
    setDraft: (text: string) => setDraft(openKey, text),
    reply: typed.reply,
    submit,
    sendAnswer,
    askToFinish,
    undoAnswer,
    dismissRow,
    open,
  };
}
