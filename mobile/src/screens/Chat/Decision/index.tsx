import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import { useOverview } from '../../../lib/overview';
import { PermissionForm, QuestionForm } from '../questions';
import type { Scrolling } from '../use-transcript-scroll';
import { agentPermissions } from './agent-permissions';

/** Wraps a transcript item so the scroll keeper can measure it and settle after it lays out. */
export function Measured({
  testID,
  register,
  scrolling,
  children,
}: {
  testID?: string;
  register: (view: View | null) => void;
  scrolling: Scrolling;
  children: ReactNode;
}) {
  return (
    <View
      testID={testID}
      collapsable={false}
      ref={register}
      onLayout={() => void scrolling.restorePosition()}
    >
      {children}
    </View>
  );
}

/** What the chat waits for the reader to answer, and what its sub-agents do. */
export function Decisions({
  data,
  name,
  scrolling,
  onAnswered,
}: {
  data: MobileChatDetail;
  name: string | undefined;
  scrolling: Scrolling;
  onAnswered: () => void;
}) {
  const { questions, permissions } = data;
  // Only the overview knows here what another chat waits for.
  const { data: overview, refresh } = useOverview();
  const all = [...permissions, ...agentPermissions(data, overview?.permissions ?? [])];
  const place = [...questions.map(({ id }) => id), ...all.map((each) => each.requestId)].join();
  const answered = () => {
    refresh();
    onAnswered();
  };
  return (
    <>
      {questions.map((question) => (
        <Measured
          key={question.id}
          testID={`decision-question-${question.id}`}
          register={(view) => scrolling.registerDecision('question', question.id, view)}
          scrolling={scrolling}
        >
          <QuestionForm prompt={question} name={name} onAnswered={onAnswered} />
        </Measured>
      ))}
      {all.map((permission) => (
        <Measured
          key={permission.requestId}
          testID={`decision-permission-${permission.requestId}`}
          register={(view) => scrolling.registerDecision('permission', permission.requestId, view)}
          scrolling={scrolling}
        >
          <PermissionForm prompt={permission} place={place} name={name} onAnswered={answered} />
        </Measured>
      ))}
    </>
  );
}
