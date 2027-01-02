import type { ReactNode } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
import {
  ArrowUp,
  Circle,
  CircleCheck,
  CircleQuestionMark,
  Send,
  ShieldAlert,
  Square,
  SquareCheck,
  type LucideIcon,
} from 'lucide-react-native';
import { SEND_IT } from '@frink/shared/lib/bot/queue';
import type { MobilePermission, MobileQuestion } from '@frink/shared/types/remote/mobile';
import { useAction } from '../../lib/connection';
import { useDraft } from '../../lib/drafts';
import { useSettled } from '../../lib/use-settled';
import { Button, IconButton } from '../../ui/button';
import { Markdown } from '../../ui/Markdown';
import { Text } from '../../ui/text';
import { radius, space, type as ramp, useTheme } from '../../ui/theme';
import { type Answers, answersFor, type Asked, withChoice, withWords } from './Decision/answers';
import { bareInput } from './Composer';
import { Fold } from './Decision/fold';
import { InlineMarkdown } from './Decision/inline-markdown';
import { Note } from './note';
import { OptionPicture } from './OptionPicture';

/** "#RRGGBB" at an opacity, so a state colour can tint a rim without a second palette entry. */
function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
}

/** An inline request that waits on the reader: amber rim, amber eyebrow, then the question.
 *  `settled` draws the same card without the amber, for one that no longer waits. */
export function DecisionCard({
  icon: Icon,
  eyebrow,
  settled = false,
  children,
}: {
  icon: LucideIcon;
  eyebrow: string;
  settled?: boolean;
  children: ReactNode;
}) {
  const t = useTheme();
  const tint = settled ? t.muted : t.attention;
  return (
    <View
      style={{
        paddingHorizontal: space.md + 2,
        paddingVertical: space.md,
        gap: space.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: settled ? t.borderSubtle : withAlpha(t.attention, t.dark ? 0.32 : 0.3),
        backgroundColor: t.solidCard,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon size={14} color={tint} strokeWidth={2.2} />
        <Text variant="label" color={settled ? 'muted' : 'attention'} style={{ flexShrink: 1 }}>
          {eyebrow}
        </Text>
      </View>
      {children}
    </View>
  );
}

/** About five lines of a question, and thirteen of a command or of a message to send. */
const QUESTION_HEIGHT = 130;
const DETAIL_HEIGHT = 264;

/** What is asked, as the agent wrote it. */
function QuestionText({ children }: { children: string }) {
  const t = useTheme();
  return (
    <Fold height={QUESTION_HEIGHT} fade={t.solidCard}>
      <Markdown content={children} />
    </Fold>
  );
}

export function AnswerField(props: TextInputProps) {
  const t = useTheme();
  return (
    <TextInput
      placeholderTextColor={t.muted}
      selectionColor={t.accent}
      maxFontSizeMultiplier={2}
      {...props}
      style={[
        ramp.secondary,
        {
          flex: 1,
          minHeight: 40,
          maxHeight: 120,
          borderRadius: radius.md,
          paddingHorizontal: space.md,
          paddingVertical: 10,
          color: t.text,
          backgroundColor: t.fill,
          borderWidth: 1,
          borderColor: t.borderSubtle,
          textAlignVertical: props.multiline ? 'top' : 'center',
        },
        bareInput,
        props.style,
      ]}
    />
  );
}

type Option = Asked['options'][number];

function choiceIcon(multiSelect: boolean, selected: boolean) {
  if (multiSelect) return selected ? SquareCheck : Square;
  return selected ? CircleCheck : Circle;
}

function OptionRow({
  option,
  multiSelect,
  selected,
  disabled,
  onToggle,
}: {
  option: Option;
  multiSelect: boolean;
  selected: boolean;
  disabled: boolean;
  onToggle: (selected: boolean) => void;
}) {
  const t = useTheme();
  const Icon = choiceIcon(multiSelect, selected);
  return (
    <Pressable
      accessibilityRole={multiSelect ? 'checkbox' : 'radio'}
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={() => onToggle(selected)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        minHeight: 44,
        paddingHorizontal: 10,
        paddingVertical: space.sm,
        borderRadius: radius.md,
        backgroundColor: selected ? t.accentSoft : pressed ? t.pressed : 'transparent',
      })}
    >
      {option.preview && <OptionPicture html={option.preview} dark={t.dark} />}
      <View style={{ paddingTop: 1 }}>
        <Icon size={18} color={selected ? t.accent : t.muted} strokeWidth={2} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <InlineMarkdown variant="secondary" style={{ fontWeight: '600' }}>
          {option.label}
        </InlineMarkdown>
        {!!option.description && (
          <InlineMarkdown variant="secondary" color="muted">
            {option.description}
          </InlineMarkdown>
        )}
      </View>
    </Pressable>
  );
}

/** One question under its heading, with its options and room for an answer of your own. */
function OneQuestion({
  asked,
  answers,
  onChange,
  disabled,
  send,
}: {
  asked: Asked;
  answers: Answers;
  onChange: (answers: Answers) => void;
  disabled: boolean;
  send: ReactNode;
}) {
  const { question, header, multiSelect, options } = asked;
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ gap: 2 }}>
        {!!header && (
          <Text variant="label" color="muted">
            {header}
          </Text>
        )}
        <QuestionText>{question}</QuestionText>
      </View>
      {multiSelect && (
        <Text variant="secondary" color="muted">
          Choose any that apply.
        </Text>
      )}
      <View style={{ gap: 2, marginHorizontal: -4 }}>
        {options.map((option) => (
          <OptionRow
            key={option.label}
            option={option}
            multiSelect={multiSelect}
            selected={answers.choices[question]?.includes(option.label) ?? false}
            disabled={disabled}
            onToggle={(selected) => onChange(withChoice(answers, asked, option.label, selected))}
          />
        ))}
      </View>
      <AnswerRow send={send}>
        <AnswerField
          accessibilityLabel={`Custom answer: ${question}`}
          placeholder="Or write your own"
          value={answers.custom[question] ?? ''}
          onChangeText={(words) => onChange(withWords(answers, asked, words))}
          multiline
          editable={!disabled}
        />
      </AnswerRow>
    </View>
  );
}

/** A question from Frink, answered inline. Unsent choices survive leaving the chat. */
export function QuestionForm({
  prompt,
  name = 'Frink',
  onAnswered,
}: {
  prompt: MobileQuestion;
  /** Who asks. */
  name?: string;
  onAnswered: () => void;
}) {
  const draft = useDraft<Answers>(
    JSON.stringify(['question', prompt.chatId, prompt.subChatId, prompt.source, prompt.id]),
    { choices: {}, custom: {}, reply: '' },
  );
  const { reply } = draft.value;
  const action = useAction();
  const answers = answersFor(prompt, draft.value);
  async function submit() {
    const result = await action.run({
      type: 'answerQuestion',
      id: prompt.id,
      source: prompt.source,
      chatId: prompt.chatId,
      subChatId: prompt.subChatId,
      answers,
      requestId: draft.requestId,
    });
    if (result) {
      draft.clear(draft.requestId);
      onAnswered();
    }
  }
  const ready = Object.values(answers).every(Boolean);
  const send = (
    <IconButton
      icon={ArrowUp}
      label="Send answer"
      tone="accent"
      size={36}
      disabled={!ready || action.busy}
      onPress={() => void submit()}
    />
  );
  const last = prompt.questions.length - 1;
  return (
    <DecisionCard icon={CircleQuestionMark} eyebrow={`${name} needs your answer`}>
      {!prompt.questions.length && (
        <>
          <QuestionText>{prompt.title}</QuestionText>
          <AnswerRow send={send}>
            <AnswerField
              accessibilityLabel="Reply to your agent"
              placeholder="Write your answer"
              value={reply}
              onChangeText={(text) => draft.update({ ...draft.value, reply: text })}
              editable={!action.busy}
              multiline
            />
          </AnswerRow>
        </>
      )}
      {prompt.questions.map((q, index) => (
        <OneQuestion
          key={q.question}
          asked={q}
          answers={draft.value}
          onChange={draft.update}
          disabled={action.busy}
          send={index === last ? send : null}
        />
      ))}
      {action.error && <Note error>{action.error}</Note>}
    </DecisionCard>
  );
}

/** A reply field with the send arrow beside it, as in the message box. */
export function AnswerRow({ children, send }: { children: ReactNode; send: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
      {children}
      {send && <View style={{ paddingBottom: 2 }}>{send}</View>}
    </View>
  );
}

const TO_ALLOW = {
  icon: ShieldAlert,
  asks: 'is asking permission',
  yes: 'Allow this time',
  no: 'Deny',
};
const TO_SEND = { icon: Send, asks: 'has a message to send', yes: SEND_IT, no: 'Not now' };

/** The command or input it is about, or a message: that one whole, as a yes is to all of it. */
function AskedAbout({ prompt: { isSend, description } }: { prompt: MobilePermission }) {
  if (isSend)
    return (
      <Text variant="secondary" selectable>
        {description}
      </Text>
    );
  return (
    <Fold height={DETAIL_HEIGHT}>
      <Text variant="mono" color="secondary" selectable>
        {description}
      </Text>
    </Fold>
  );
}

/** A permission Frink asked for, e.g. to run a command. Some kinds can only be answered on the computer. */
export function PermissionForm({
  prompt,
  place = '',
  name = 'Frink',
  onAnswered,
}: {
  prompt: MobilePermission;
  /** Changes whenever it may have moved, as when one above it is answered. */
  place?: string;
  /** Who asks. */
  name?: string;
  onAnswered: () => void;
}) {
  const t = useTheme();
  const { subAgentTitle } = prompt;
  const words = prompt.isSend ? TO_SEND : TO_ALLOW;
  const action = useAction();
  const settled = useSettled(`${prompt.requestId} ${place}`);
  async function respond(approved: boolean) {
    if (
      await action.run({
        type: 'respondPermission',
        requestId: prompt.requestId,
        chatId: prompt.chatId,
        subChatId: prompt.subChatId,
        approved,
      })
    )
      onAnswered();
  }
  return (
    <DecisionCard
      icon={words.icon}
      eyebrow={subAgentTitle ? `Sub-agent: ${subAgentTitle}` : `${name} ${words.asks}`}
    >
      <View style={{ gap: space.sm }}>
        <Text variant="row">{prompt.title}</Text>
        {!!prompt.description && (
          <View
            style={{
              borderRadius: radius.md,
              backgroundColor: t.fill,
              paddingHorizontal: space.md,
              paddingVertical: 10,
            }}
          >
            <AskedAbout prompt={prompt} />
          </View>
        )}
      </View>
      {action.error && <Note error>{action.error}</Note>}
      {prompt.supported ? (
        <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: 'flex-end' }}>
          <Button
            small
            variant="secondary"
            disabled={action.busy || !settled}
            onPress={() => void respond(false)}
          >
            {words.no}
          </Button>
          <Button small busy={action.busy} disabled={!settled} onPress={() => void respond(true)}>
            {words.yes}
          </Button>
        </View>
      ) : (
        <Note>Answer this one in Frink on your computer.</Note>
      )}
    </DecisionCard>
  );
}
