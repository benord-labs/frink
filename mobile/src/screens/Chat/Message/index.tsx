import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Check, Copy, CornerDownRight } from 'lucide-react-native';
import { formatWorkedLabel } from '@frink/shared/lib/elapsed-time/format-elapsed-time';
import type { MobileActivity, MobileTextRun } from '@frink/shared/types/remote/mobile';
import type { PendingMessage } from '../../../lib/chat/pending';
import { GlassSurface } from '../../../ui/material';
import { Markdown } from '../../../ui/Markdown';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { LinkedChats } from '../LinkedChats';
import { Note } from '../note';
import { PlanCard, type PendingPlan } from '../plan';
import { AgentRow } from './agent-row';
import { AnsweredCard } from './answered-card';
import { Attachments, type ChatPictures } from './attachments';
import { Disclosure } from './disclosure';
import { OwnFold } from './fold';
import { MentionText } from './mention-text';
import { attachmentsOf, contentGroups, copyText, type Group, type Work } from './parts';
import { ToolRun } from './tool-run';
import { useAnswerStart } from './use-answer-start';

/** The phone's own words: a right-aligned bubble on the shared glass material. */
function Bubble({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return (
    <GlassSurface
      style={{
        maxWidth: '84%',
        paddingHorizontal: compact ? space.md : 14,
        paddingVertical: compact ? space.sm : 10,
        borderRadius: compact ? radius.lg : radius.xl,
      }}
    >
      {children}
    </GlassSurface>
  );
}

/** A note steered into a running turn: the user's words, tagged so it reads as mid-turn. */
function SteerBubble({ text, runs }: { text: string; runs?: MobileTextRun[] }) {
  const t = useTheme();
  return (
    <View
      accessibilityLabel={`Steered, picked up at the next step: ${text}`}
      style={{ alignItems: 'flex-end', gap: space.xs, marginVertical: space.xs }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <CornerDownRight size={13} color={t.muted} strokeWidth={2.2} />
        <Text variant="label" color="muted">
          Steered
        </Text>
      </View>
      <Bubble compact>
        <MentionText variant="secondary" text={text} runs={runs} />
      </Bubble>
    </View>
  );
}

type Prose = Extract<Group, { type: 'text' }>;

function CopyAction({ text }: { text: string }) {
  const t = useTheme();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await Clipboard.setStringAsync(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  const copied = state === 'copied';
  return (
    <View style={{ gap: space.sm }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Message copied' : 'Copy message'}
        onPress={() => void copy()}
        hitSlop={12}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          height: 28,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          opacity: pressed ? 0.5 : 0.85,
        })}
      >
        {copied ? (
          <Check size={15} color={t.muted} strokeWidth={2.2} />
        ) : (
          <Copy size={15} color={t.muted} strokeWidth={2} />
        )}
        {copied && (
          <Text variant="label" color="muted">
            Copied
          </Text>
        )}
      </Pressable>
      {state === 'failed' && (
        <Note error>Couldn’t copy. Press and hold the text to select it.</Note>
      )}
    </View>
  );
}

/** What a finished reply did before its answer, behind one line: "Worked for 2m 10s". */
function WorkFold({ work, label }: { work: Work; label: string }) {
  return (
    <Disclosure label={label}>
      <View style={{ gap: space.sm }}>
        {work.groups.map((group, index) =>
          group.type === 'tools' ? (
            <ToolRun key={index} tools={group.tools} />
          ) : (
            group.type === 'text' && <Markdown key={index} content={group.text} />
          ),
        )}
      </View>
    </Disclosure>
  );
}

type GroupProps = {
  message: PendingMessage;
  activity: MobileActivity;
  group: Group;
  /** Nothing follows it in the message. */
  isLast: boolean;
  plan?: PendingPlan;
  pictures: ChatPictures;
};

function AssistantGroup({ message, activity, group, isLast, plan, pictures }: GroupProps) {
  if (group.type === 'pictures')
    return (
      <Attachments messageId={message.id} items={group.items} end={false} pictures={pictures} />
    );
  if (group.type === 'work')
    return (
      <WorkFold
        work={group}
        label={formatWorkedLabel(message.durationMs, activity === 'background')}
      />
    );
  if (group.type === 'tools')
    return <ToolRun tools={group.tools} isLive={isLast && activity === 'running'} />;
  if (group.type === 'answered') return <AnsweredCard answered={group.answered} />;
  if (group.type === 'agent') return <AgentRow agent={group.agent} />;
  if (group.type === 'steer') return <SteerBubble text={group.text} runs={group.runs} />;
  if (group.type === 'plan')
    return <PlanCard text={group.text} pending={plan?.id === group.id ? plan : undefined} />;
  return <Markdown content={group.text} />;
}

/** A message the computer hasn't saved yet: dimmed while it goes, tappable once it failed. */
export function PendingCaption({
  message,
  name = 'Frink',
  onRetry,
  onDiscard,
}: {
  message: PendingMessage;
  /** Who reads it. */
  name?: string;
  onRetry?: (id: string) => void;
  onDiscard?: (id: string) => void;
}) {
  if (message.pending !== 'failed')
    return (
      <Text variant="label" color="muted">
        {message.pending === 'sent' ? `${name} reads this at its next step` : 'Sending…'}
      </Text>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Press and hold to discard it"
      onPress={() => onRetry?.(message.id)}
      onLongPress={() => onDiscard?.(message.id)}
      hitSlop={8}
      style={{ maxWidth: '84%', alignItems: 'flex-end', gap: 2 }}
    >
      <Text variant="label" color="danger">
        Not delivered · Tap to retry
      </Text>
      {!!message.error && (
        <Text variant="label" color="muted" style={{ textAlign: 'right' }}>
          {message.error}
        </Text>
      )}
    </Pressable>
  );
}

type MessageProps = {
  message: PendingMessage;
  /** What the chat does with this message now: idle for any but the newest reply. */
  activity?: MobileActivity;
  latest?: boolean;
  /** Nothing has been said since, by the person either. */
  isNewest?: boolean;
  plan?: PendingPlan;
  pictures: ChatPictures;
  onRetry?: (id: string) => void;
  onDiscard?: (id: string) => void;
};

/** The user's words: what they attached, then their bubble or the questions they answered. */
function OwnMessage({ message, pictures, onRetry, onDiscard }: MessageProps) {
  const { answered } = message;
  const prose = contentGroups(message).filter((group): group is Prose => group.type === 'text');
  return (
    <View testID={`message-${message.id}`} style={{ alignItems: 'flex-end', gap: 6 }}>
      <View
        style={{
          alignSelf: 'stretch',
          alignItems: answered ? 'stretch' : 'flex-end',
          gap: 6,
          opacity: message.pending ? 0.6 : 1,
        }}
      >
        <Attachments
          messageId={message.id}
          items={attachmentsOf(message)}
          end
          pictures={pictures}
        />
        {answered && <AnsweredCard answered={answered} />}
        {!answered && prose.length > 0 && (
          <Bubble>
            <OwnFold>
              <View style={{ gap: space.sm }}>
                {prose.map((group, index) => (
                  <MentionText key={`${index}-${group.text}`} text={group.text} runs={group.runs} />
                ))}
              </View>
            </OwnFold>
          </Bubble>
        )}
      </View>
      {message.pending && (
        <PendingCaption message={message} onRetry={onRetry} onDiscard={onDiscard} />
      )}
    </View>
  );
}

function Reply({ message, activity = 'idle', latest = false, plan, pictures }: MessageProps) {
  const groups = contentGroups(message, useAnswerStart(message, activity));
  // Copy sits under the last prose or plan, not after trailing tool steps.
  const lastText = latest
    ? groups.findLastIndex((group) => group.type === 'text' || group.type === 'plan')
    : -1;
  const answer =
    groups[0]?.type === 'work' ? groups.findIndex((group) => group.type === 'text') : -1;
  return (
    <View testID={`message-${message.id}`} style={{ alignSelf: 'stretch', gap: space.sm }}>
      {message.role === 'system' && (
        <Text variant="label" color="muted">
          System
        </Text>
      )}
      <Attachments
        messageId={message.id}
        items={attachmentsOf(message)}
        end={false}
        pictures={pictures}
      />
      {groups.map((group, index) => (
        <View key={`${group.type}-${index}`} style={{ gap: space.xs }}>
          {index === answer && (
            <Text variant="label" color="muted" style={{ paddingTop: space.sm }}>
              Response
            </Text>
          )}
          <AssistantGroup
            message={message}
            activity={activity}
            group={group}
            isLast={index === groups.length - 1}
            plan={plan}
            pictures={pictures}
          />
          {index === lastText && <CopyAction text={copyText(groups)} />}
        </View>
      ))}
    </View>
  );
}

/** One message. Only the newest reply (`latest`) carries a Copy button, so a long chat isn't a
 *  column of repeated icons; earlier replies stay selectable. `plan` is the one awaiting review. */
export function Message(props: MessageProps) {
  if (props.message.role === 'user') return <OwnMessage {...props} />;
  return (
    <View style={{ gap: 10 }}>
      <LinkedChats
        text={props.message.text}
        isNewest={!!props.isNewest}
        isRunning={props.activity === 'running'}
      >
        <Reply {...props} />
      </LinkedChats>
    </View>
  );
}
