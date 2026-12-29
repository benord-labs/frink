import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ArrowUp, ChevronDown, ChevronUp, ClipboardList } from 'lucide-react-native';
import { APPROVE_PLAN_LABEL, PLAN_READY_TITLE } from '@frink/shared/lib/plan-words';
import { useAction } from '../../lib/connection';
import { useDraft } from '../../lib/drafts';
import { Button, IconButton } from '../../ui/button';
import { Markdown } from '../../ui/Markdown';
import { space, useTheme } from '../../ui/theme';
import { Fold } from './Decision/fold';
import { InlineMarkdown } from './Decision/inline-markdown';
import { headline } from './Decision/inline-runs';
import { Note } from './note';
import { AnswerField, AnswerRow, DecisionCard } from './questions';

/** The plan waiting for review, and where its decision goes. */
export type PendingPlan = { id: string; chatId: string; subChatId: string; onDecided: () => void };

/** About ten lines of a plan. */
const PLAN_HEIGHT = 250;

/** Approve starts the build, as in the desktop app; Send back replies with a note and Frink replans. */
function PlanDecision({ plan }: { plan: PendingPlan }) {
  const { id, chatId, subChatId } = plan;
  const draft = useDraft(JSON.stringify(['plan', chatId, subChatId, id]), '');
  const [writing, setWriting] = useState(!!draft.value);
  const action = useAction();
  async function decide(approve: boolean) {
    const { requestId } = draft;
    const done = await action.run(
      approve
        ? { type: 'approvePlan', chatId, subChatId, planId: id, requestId }
        : { type: 'sendMessage', chatId, subChatId, requestId, text: draft.value.trim() },
    );
    if (!done) return;
    draft.clear(requestId);
    plan.onDecided();
  }
  return (
    <>
      {writing && (
        <AnswerRow
          send={
            <IconButton
              icon={ArrowUp}
              label="Send back"
              tone="accent"
              size={36}
              disabled={!draft.value.trim() || action.busy}
              onPress={() => void decide(false)}
            />
          }
        >
          <AnswerField
            accessibilityLabel="What should change"
            placeholder="What should Frink change?"
            value={draft.value}
            onChangeText={draft.update}
            editable={!action.busy}
            autoFocus
            multiline
          />
        </AnswerRow>
      )}
      {action.error && <Note error>{action.error}</Note>}
      <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: 'flex-end' }}>
        <Button
          small
          variant="secondary"
          disabled={action.busy}
          onPress={() => setWriting(!writing)}
        >
          {writing ? 'Cancel' : 'Send back'}
        </Button>
        {!writing && (
          <Button small disabled={action.busy} busy={action.busy} onPress={() => void decide(true)}>
            {APPROVE_PLAN_LABEL}
          </Button>
        )}
      </View>
    </>
  );
}

/** A plan that no longer waits, closed until it is asked for. */
function SettledPlan({ text }: { text: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <DecisionCard icon={ClipboardList} eyebrow="Plan" settled>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? 'Hide the plan' : 'Show the plan'}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        hitSlop={12}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}
      >
        <InlineMarkdown
          variant="secondary"
          color="secondary"
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {headline(text)}
        </InlineMarkdown>
        <Chevron size={16} color={t.muted} strokeWidth={2} />
      </Pressable>
      {open && <Markdown content={text} />}
    </DecisionCard>
  );
}

/** A plan Frink wrote. The one waiting for review carries its decision; earlier ones just read. */
export function PlanCard({ text, pending }: { text: string; pending?: PendingPlan }) {
  const t = useTheme();
  if (!pending) return <SettledPlan text={text} />;
  return (
    <DecisionCard icon={ClipboardList} eyebrow={PLAN_READY_TITLE}>
      <Fold height={PLAN_HEIGHT} fade={t.solidCard}>
        <Markdown content={text} />
      </Fold>
      <PlanDecision plan={pending} />
    </DecisionCard>
  );
}
