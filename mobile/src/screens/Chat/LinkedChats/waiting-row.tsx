import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { ArrowUp } from 'lucide-react-native';
import { foldQuestion } from '@frink/shared/lib/brief/long-question';
import { lostWords } from '@frink/shared/lib/brief/rows';
import type { BriefAnswer, BriefRow } from '@frink/shared/types/brief';
import { shortAge } from '../../../lib/status';
import { Button, IconButton } from '../../../ui/button';
import { Text } from '../../../ui/text';
import { space } from '../../../ui/theme';
import { BotChip } from '../Bot/bubble';
import { AnswerField, AnswerRow } from '../questions';

type Props = {
  row: BriefRow;
  /** Whether its answers show, or only what it asks. */
  isOpen: boolean;
  onShow: () => void;
  /** What was sent, or why it was not. */
  answer: BriefAnswer | undefined;
  draft: string;
  onDraft: (words: string) => void;
  /** The box for own words has the cursor, or has lost it. */
  onWriting: (isWriting: boolean) => void;
  onAnswer: (words: string) => void;
  onUndo: (answer: BriefAnswer) => void;
  onOpen: () => void;
};

/** A button of words only, whose words stand in line with the text above it. */
const TEXT_BUTTON = { minHeight: 44, paddingHorizontal: 0 } as const;

function Sent({ answer, onUndo }: { answer: BriefAnswer } & Pick<Props, 'onUndo'>) {
  const isHeld = answer.state === 'held';
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm }}
    >
      <Text variant="secondary" color="muted" style={{ flex: 1 }}>
        {`${isHeld ? 'Sending' : 'Sent'}: ${answer.text}`}
      </Text>
      {isHeld && !!answer.id && (
        <Button small variant="plain" onPress={() => onUndo(answer)} style={TEXT_BUTTON}>
          Undo
        </Button>
      )}
    </View>
  );
}

function OwnWords({
  row,
  draft,
  onDraft,
  onAnswer,
  onWriting,
  autoFocus,
}: Props & { /** Opened by a tap, so the words can be typed at once. */ autoFocus: boolean }) {
  const words = draft.trim();
  return (
    <AnswerRow
      send={
        words ? (
          <IconButton
            icon={ArrowUp}
            label="Send answer"
            tone="accent"
            onPress={() => onAnswer(words)}
          />
        ) : null
      }
    >
      <AnswerField
        accessibilityLabel={`Your answer to: ${row.title}`}
        placeholder="Answer in your own words"
        autoFocus={autoFocus}
        value={draft}
        onChangeText={onDraft}
        onFocus={() => onWriting(true)}
        onBlur={() => onWriting(false)}
        multiline
      />
    </AnswerRow>
  );
}

function Answers(props: Props) {
  const { row, draft, onAnswer, onOpen } = props;
  const [isWriting, setIsWriting] = useState(false);
  const canAnswer = row.kind !== 'review';
  const hasBox = canAnswer && (isWriting || draft !== '' || !row.options.length);
  return (
    <>
      {(!canAnswer || row.options.length > 0) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: 4 }}>
          {!canAnswer && <BotChip onPress={onOpen}>Open chat</BotChip>}
          {canAnswer &&
            row.options.map((option) => (
              <View key={option} style={{ maxWidth: '100%' }}>
                <BotChip onPress={() => onAnswer(option)}>{option}</BotChip>
              </View>
            ))}
          {canAnswer && !hasBox && (
            <Button small variant="plain" onPress={() => setIsWriting(true)} style={TEXT_BUTTON}>
              Something else
            </Button>
          )}
        </View>
      )}
      {hasBox && <OwnWords {...props} autoFocus={isWriting} />}
    </>
  );
}

/** About four lines on the narrowest phone. */
const LONG = 170;

/** What is asked. A long one is cut in its middle, so its last sentence is always readable. */
function Asked({ children }: { children: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const folded = isOpen ? null : foldQuestion(children, LONG);
  return (
    <>
      <Text
        variant="row"
        selectable
        numberOfLines={folded ? 2 : undefined}
        style={{ fontWeight: '400' }}
      >
        {folded?.start ?? children}
      </Text>
      {folded && (
        <>
          <Text
            accessibilityRole="button"
            variant="secondary"
            color="accent"
            onPress={() => setIsOpen(true)}
            style={{ paddingVertical: 6 }}
          >
            Show more
          </Text>
          <Text variant="row" selectable style={{ fontWeight: '400' }}>
            {folded.end}
          </Text>
        </>
      )}
    </>
  );
}

/** What stands beside the question and often says what it is about, or what a yes costs. */
function Around({ children }: { children: string | undefined }) {
  if (!children) return null;
  return (
    <Text variant="secondary" color="secondary" selectable>
      {children}
    </Text>
  );
}

/** Large text needs its lines, so nothing is cut above the usual sizes, as in the chat list. */
function useLines(usual: number) {
  return useWindowDimensions().fontScale > 1.2 ? undefined : usual;
}

function Name({ row }: Pick<Props, 'row'>) {
  const lines = useLines(1);
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Text variant="secondary" color="muted" numberOfLines={lines} style={{ flex: 1 }}>
        {row.chat}
      </Text>
      <Text variant="secondary" color="muted">
        {shortAge(new Date(row.since).toISOString())}
      </Text>
    </View>
  );
}

const ROW = { paddingHorizontal: 15, paddingVertical: 12, gap: 6 } as const;

function ClosedRow({ row, onShow }: Props) {
  const lines = useLines(2);
  return (
    <Pressable
      testID={`waiting-${row.key}`}
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      aria-expanded={false}
      onPress={onShow}
      style={({ pressed }) => ({ ...ROW, opacity: pressed ? 0.6 : 1 })}
    >
      <Name row={row} />
      <Text variant="row" numberOfLines={lines} style={{ fontWeight: '400' }}>
        {foldQuestion(row.title, LONG)?.end ?? row.title}
      </Text>
    </Pressable>
  );
}

function OpenRow(props: Props) {
  const { row, answer, draft, onUndo, onOpen } = props;
  const lost = lostWords(answer, draft, row);
  return (
    <View testID={`waiting-${row.key}`} style={ROW}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${row.chat}`}
        onPress={onOpen}
        hitSlop={{ top: 12, bottom: 6 }}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Name row={row} />
      </Pressable>
      <Around>{row.before}</Around>
      <Asked>{row.title}</Asked>
      <Around>{row.after}</Around>
      {!!row.why && (
        <Text variant="secondary" color="muted">
          {row.why}
        </Text>
      )}
      <Around>{row.asked && `It asked: ${row.asked}`}</Around>
      {answer?.state === 'refused' && (
        <Text variant="secondary" color="danger" accessibilityLiveRegion="polite">
          {`Not sent. ${answer.reason ?? ''}${lost ? ` You wrote: ${lost}` : ''}`}
        </Text>
      )}
      {answer && answer.state !== 'refused' ? (
        <Sent answer={answer} onUndo={onUndo} />
      ) : (
        <Answers {...props} />
      )}
    </View>
  );
}

/** What another chat waits for, in that chat's own words, answered here. */
export function WaitingRow(props: Props) {
  return props.isOpen ? <OpenRow {...props} /> : <ClosedRow {...props} />;
}
