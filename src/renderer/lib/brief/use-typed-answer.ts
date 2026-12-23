import { useEffect, useState } from 'react';
import { mayAnswerSeveral } from '../../../shared/lib/brief/naming';
import { BRIEF_SHOWN, type BriefRow } from '../../../shared/types/brief';
import { trpc } from '../trpc';
import { asksToCatchUp, asksWhatIsRunning } from './brief-text';

type RowAnswer = { row: BriefRow; text: string };

/** What the panel says back about typed words, just above the box. */
type BoxReplyState =
  | { kind: 'running' | 'sorting' | 'unsure' }
  | { kind: 'plan'; answers: RowAnswer[]; unmatched: string }
  | { kind: 'left'; unmatched: string };

type TypedAnswerInput = {
  /** The open row's key, or empty when nothing waits. */
  openKey: string;
  waiting: BriefRow[];
  drafts: Record<string, string>;
  setDrafts: (change: (drafts: Record<string, string>) => Record<string, string>) => void;
  select: (key: string) => void;
  send: (row: BriefRow, text: string) => void;
  catchUp: () => void;
};

/** Where typed words go: to the open row, to several rows, or nowhere because they were a question
 * for the panel itself. */
export function useTypedAnswer(input: TypedAnswerInput) {
  const { openKey, waiting, drafts, setDrafts, select, send, catchUp } = input;
  const [reply, setReply] = useState<(BoxReplyState & { rowKey: string }) | null>(null);
  const utils = trpc.useUtils();
  const route = trpc.brief.route.useMutation();

  /** Changing any words also drops what the panel was working out, or had said, about them. */
  function setDraft(key: string, text: string) {
    route.reset();
    setReply(null);
    setDrafts((current) => ({ ...current, [key]: text }));
  }

  /** Sends each part to its own row. Words that fit nowhere stay in the box. */
  function sendParts({ answers, unmatched }: { answers: RowAnswer[]; unmatched: string }) {
    for (const { row, text } of answers) send(row, text);
    const left = waiting.filter((row) => !answers.some((answer) => answer.row.key === row.key));
    const next =
      left.find(({ key }) => key === openKey) ?? left.find(({ key }) => !drafts[key]?.trim());
    const nextKey = next?.key ?? '';
    setDraft(openKey, '');
    if (next) select(nextKey);
    if (!unmatched) return;
    setDraft(nextKey, unmatched);
    setReply({ kind: 'left', unmatched, rowKey: nextKey });
  }

  function sort(text: string) {
    const unsure = () => setReply({ kind: 'unsure', rowKey: openKey });
    setReply({ kind: 'sorting', rowKey: openKey });
    route.mutate(
      { text, openKey, rowKeys: waiting.map(({ key }) => key) },
      {
        onSuccess: (routed) => {
          if (!routed) return unsure();
          const answers = routed.answers.flatMap(({ rowKey, text }) => {
            const row = waiting.find(({ key }) => key === rowKey);
            return row ? [{ row, text }] : [];
          });
          const plan = { answers, unmatched: routed.unmatched };
          if (routed.sure) sendParts(plan);
          else setReply({ kind: 'plan', ...plan, rowKey: openKey });
        },
        onError: unsure,
      },
    );
  }

  const said = reply?.rowKey === openKey ? reply : null;

  function isForOpenRow(text: string): boolean {
    const open = waiting.find(({ key }) => key === openKey);
    if (!open || open.kind === 'review') return false;
    const others = waiting.filter((row) => row !== open);
    // Told once that it was not clear, pressing Enter again means the open row.
    return said?.kind === 'unsure' || !mayAnswerSeveral(text, open, others);
  }

  /** Takes the typed words, unless they are only for the open row. True when taken. */
  function takeTyped(text: string): boolean {
    if (!text) return false;
    if (asksWhatIsRunning(text)) {
      void utils.brief.get.invalidate();
      setDraft(openKey, '');
      setReply({ kind: 'running', rowKey: openKey });
      return true;
    }
    if (asksToCatchUp(text)) {
      setDraft(openKey, '');
      catchUp();
      return true;
    }
    if (said?.kind === 'sorting') return true;
    if (said?.kind === 'plan') {
      sendParts(said);
      return true;
    }
    if (isForOpenRow(text)) return false;
    sort(text);
    return true;
  }

  // What was running then says nothing about now.
  useEffect(
    () =>
      window.desktopApi.on(BRIEF_SHOWN, () =>
        setReply((current) => (current?.kind === 'running' ? null : current)),
      ),
    [],
  );

  return { reply: said, setDraft, takeTyped };
}
