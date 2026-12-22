import { useEffect, useState } from 'react';
import { BRIEF_SHOWN, type BriefAnswer, type BriefRow } from '../../../shared/types/brief';
import type { TrayTarget } from '../../../shared/types/tray';
import { useBrief } from './use-brief';
import { useBriefRows } from './use-brief-rows';
import { useRowSelection } from './use-row-selection';

export type BriefPanelState = ReturnType<typeof useBriefPanel>;

/** The panel's state: which row is open, the words typed for each row, and what was sent. */
export function useBriefPanel() {
  const [showOlder, setShowOlder] = useState(false);
  const { brief: query, answers, send, undo, dismiss, openTarget } = useBrief(showOlder);
  const brief = query.data;
  const [shownAt, setShownAt] = useState(Date.now);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [returned, setReturned] = useState<string[]>([]);

  const shown = useBriefRows({ brief, answers, drafts, shownAt, showOlder });
  const { rows, unfinished, waiting, answerOf } = shown;
  const selection = useRowSelection(waiting);
  const { selected, option, select } = selection;
  const draft = selected ? (drafts[selected.key] ?? '') : '';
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
    held.length > 0 ||
    waiting.some(({ key }) => drafts[key]?.trim()) ||
    unfinished.some(({ key }) => answerOf.get(key)?.state === 'refused');

  function setDraft(key: string, text: string) {
    setDrafts((current) => ({ ...current, [key]: text }));
  }

  /** The words go back to the row they were for, ready to change and send again. */
  function giveBack({ rowKey, text }: BriefAnswer) {
    // Nobody typed the words sent about unfinished work, so there are none to give back.
    if (unfinished.some(({ key }) => key === rowKey)) return;
    setDrafts((current) => (current[rowKey]?.trim() ? current : { ...current, [rowKey]: text }));
    if (!draft.trim()) select(rowKey);
  }

  function sendAnswer(row: BriefRow, text: string) {
    send.mutate({ rowKey: row.key, reply: row.reply, text });
    setDraft(row.key, '');
    const index = waiting.indexOf(row);
    const next = waiting[index + 1] ?? waiting[0];
    if (next !== row) select(next.key);
  }

  /** Asks the chat that left this work to finish it, leaving the open question open. */
  function askToFinish(row: BriefRow) {
    send.mutate({ rowKey: row.key, reply: row.reply, text: row.options[0] });
  }

  /** Sends the typed words, or the highlighted answer when nothing is typed. */
  function submit() {
    if (!selected) return;
    if (selected.kind === 'review') return open(selected.target);
    const text = draft.trim() || selected.options[option];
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

  function dismissRow(row: BriefRow) {
    setDraft(row.key, '');
    shown.forget(row);
    dismiss.mutate({ rowKey: row.key, reply: row.reply });
  }

  function open(target: TrayTarget) {
    openTarget.mutate(target);
    window.desktopApi.brief.hide();
  }

  useEffect(
    () =>
      window.desktopApi.on(BRIEF_SHOWN, () => {
        setShownAt(Date.now());
        setShowOlder(false);
      }),
    [],
  );

  // While something is pending, clicking away must not hide the panel.
  useEffect(() => window.desktopApi.brief.setPending(isPending), [isPending]);

  return {
    query,
    ...shown,
    showOlder: () => setShowOlder(true),
    lastAnswer: [...answerOf.values()].at(-1) ?? null,
    lastHeld: held.at(-1) ?? null,
    ...selection,
    draft,
    setDraft: (text: string) => selected && setDraft(selected.key, text),
    submit,
    sendAnswer,
    askToFinish,
    undoAnswer,
    dismissRow,
    open,
  };
}
