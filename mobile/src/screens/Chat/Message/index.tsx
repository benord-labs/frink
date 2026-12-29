import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Check, Copy, CornerDownRight } from 'lucide-react-native';
import type { MobileTextRun } from '@frink/shared/types/remote/mobile';
import type { PendingMessage } from '../../../lib/chat/pending';
import { GlassSurface } from '../../../ui/material';
import { Markdown } from '../../../ui/Markdown';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { PlanCard, type PendingPlan } from '../plan';
import { AgentRow } from './agent-row';
import { Attachments, type ChatPictures } from './attachments';
import { MentionText } from './mention-text';
import { attachmentsOf, contentGroups, copyText, type Group } from './parts';
import { ToolRun } from './tool-run';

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

function AssistantGroup({
  messageId,
  group,
  plan,
  pictures,
}: {
  messageId: string;
  group: Group;
  plan?: PendingPlan;
  pictures: ChatPictures;
}) {
  if (group.type === 'pictures')
    return (
      <Attachments messageId={messageId} items={group.items} end={false} pictures={pictures} />
    );
  if (group.type === 'tools') return <ToolRun tools={group.tools} />;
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

/** One message. Only the newest reply (`latest`) carries a Copy button, so a long chat isn't a
 *  column of repeated icons; earlier replies stay selectable. `plan` is the one awaiting review. */
export function Message({
  message,
  latest = false,
  plan,
  pictures,
  onRetry,
  onDiscard,
}: {
  message: PendingMessage;
  latest?: boolean;
  plan?: PendingPlan;
  pictures: ChatPictures;
  onRetry?: (id: string) => void;
  onDiscard?: (id: string) => void;
}) {
  const groups = contentGroups(message);
  const attachments = attachmentsOf(message);
  const text = copyText(groups);
  // Copy sits under the last prose or plan, not after trailing tool steps.
  const lastText = latest
    ? groups.findLastIndex((group) => group.type === 'text' || group.type === 'plan')
    : -1;
  if (message.role === 'user') {
    const prose = groups.filter((group): group is Prose => group.type === 'text');
    return (
      <View testID={`message-${message.id}`} style={{ alignItems: 'flex-end', gap: 6 }}>
        <View
          style={{
            alignSelf: 'stretch',
            alignItems: 'flex-end',
            gap: 6,
            opacity: message.pending ? 0.6 : 1,
          }}
        >
          <Attachments messageId={message.id} items={attachments} end pictures={pictures} />
          {prose.length > 0 && (
            <Bubble>
              <View style={{ gap: space.sm }}>
                {prose.map((group, index) => (
                  <MentionText key={`${index}-${group.text}`} text={group.text} runs={group.runs} />
                ))}
              </View>
            </Bubble>
          )}
        </View>
        {message.pending && (
          <PendingCaption message={message} onRetry={onRetry} onDiscard={onDiscard} />
        )}
      </View>
    );
  }
  return (
    <View testID={`message-${message.id}`} style={{ alignSelf: 'stretch', gap: space.sm }}>
      {message.role === 'system' && (
        <Text variant="label" color="muted">
          System
        </Text>
      )}
      <Attachments messageId={message.id} items={attachments} end={false} pictures={pictures} />
      {groups.map((group, index) => (
        <View key={`${group.type}-${index}`} style={{ gap: space.xs }}>
          <AssistantGroup messageId={message.id} group={group} plan={plan} pictures={pictures} />
          {index === lastText && <CopyAction text={text} />}
        </View>
      ))}
    </View>
  );
}
