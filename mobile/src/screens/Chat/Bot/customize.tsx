import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TextInput, View } from 'react-native';
import {
  QUIET_HOURS,
  REPLY_WORDS,
  SEND_WORDS,
  replyTimesSchema,
  secondsIn,
  timeIn,
  type BotReplyTimes,
} from '@frink/shared/lib/bot/replies';
import type { MobileBotTask } from '@frink/shared/types/remote/mobile-bot';
import { useConnection } from '../../../lib/connection';
import { bareInput } from '../../../ui/search-field';
import { Switch } from '../../../ui/switch';
import { Text } from '../../../ui/text';
import { GUTTER, radius, space, type as ramp, useTheme } from '../../../ui/theme';
import { Sheet, SheetSection } from '../Composer/sheet';
import { Note } from '../note';
import { ComingUp } from './coming-up';

/** Saved once they are done typing in it, or leave. What makes no sense puts back what it had. */
function Box<T extends string | number>({
  label,
  value,
  read,
  onChange,
}: {
  label: string;
  value: T;
  read: (text: string) => T | null;
  onChange: (value: T) => void;
}) {
  const t = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const save = useRef(() => {});
  save.current = () => {
    const next = draft === null ? null : read(draft);
    setDraft(null);
    if (next !== null && next !== value) onChange(next);
  };
  useEffect(() => () => save.current(), []);
  return (
    <TextInput
      accessibilityLabel={label}
      keyboardType="numbers-and-punctuation"
      returnKeyType="done"
      selectTextOnFocus
      selectionColor={t.accent}
      maxFontSizeMultiplier={1.6}
      value={draft ?? String(value)}
      onChangeText={setDraft}
      onBlur={() => save.current()}
      style={[
        ramp.body,
        bareInput,
        {
          minWidth: 76,
          minHeight: 44,
          paddingHorizontal: space.md,
          borderRadius: radius.md,
          backgroundColor: t.fill,
          color: t.text,
          textAlign: 'center',
        },
      ]}
    />
  );
}

const Row = ({ children }: { children: ReactNode }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>{children}</View>
);

/** When it answers people for an app, as under Customize on the computer. */
function Replies({
  times,
  onChange,
}: {
  times: BotReplyTimes;
  onChange: (t: BotReplyTimes) => void;
}) {
  const { wait, quiet } = times;
  // Switched off and on again, the hours are the ones they had.
  const [hours, setHours] = useState(quiet ?? QUIET_HOURS);
  const setQuiet = (next: BotReplyTimes['quiet']) => {
    setHours(next ?? quiet ?? hours);
    onChange({ wait, quiet: next });
  };
  const setWait = (part: Partial<BotReplyTimes['wait']>) =>
    onChange({ wait: { ...wait, ...part }, quiet });
  return (
    <View style={{ paddingHorizontal: GUTTER, paddingVertical: space.sm, gap: space.xl }}>
      <View style={{ gap: space.md }}>
        <Text variant="row">{REPLY_WORDS.wait}</Text>
        <Row>
          <Box
            label="Shortest wait"
            value={wait.from}
            read={secondsIn}
            onChange={(from) => setWait({ from })}
          />
          <Text color="muted">to</Text>
          <Box
            label="Longest wait"
            value={wait.to}
            read={secondsIn}
            onChange={(to) => setWait({ to })}
          />
          <Text color="muted">{REPLY_WORDS.unit}</Text>
        </Row>
      </View>
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text variant="row" style={{ flex: 1 }}>
            {REPLY_WORDS.quiet}
          </Text>
          <Switch
            accessibilityLabel={REPLY_WORDS.quiet}
            value={quiet !== null}
            onValueChange={(on) => setQuiet(on ? hours : null)}
          />
        </View>
        {quiet && (
          <Row>
            <Box
              label="Quiet from"
              value={quiet.from}
              read={timeIn}
              onChange={(from) => setQuiet({ ...quiet, from })}
            />
            <Text color="muted">to</Text>
            <Box
              label="Quiet until"
              value={quiet.to}
              read={timeIn}
              onChange={(to) => setQuiet({ ...quiet, to })}
            />
          </Row>
        )}
      </View>
    </View>
  );
}

/** Whether it shows messages before they go. */
function ShowFirst({ isOn, onSaved }: { isOn: boolean; onSaved: () => void }) {
  const { request } = useConnection();
  const [on, setOn] = useState(isOn);
  const [error, setError] = useState<string | null>(null);
  const change = async (next: boolean) => {
    setOn(next);
    setError(null);
    try {
      await request({ type: 'botAsksToSend', on: next });
      onSaved();
    } catch (failure) {
      setOn(!next);
      setError(failure instanceof Error ? failure.message : 'Could not save that.');
    }
  };
  return (
    <SheetSection footer={SEND_WORDS.note}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: GUTTER,
          paddingVertical: space.sm,
        }}
      >
        <Text variant="row" style={{ flex: 1 }}>
          {SEND_WORDS.title}
        </Text>
        <Switch
          accessibilityLabel={SEND_WORDS.title}
          value={on}
          onValueChange={(next) => void change(next)}
        />
      </View>
      {error && <Note error>{error}</Note>}
    </SheetSection>
  );
}

/** What makes the bot yours that a phone can set. */
export function BotCustomize({
  replyTimes,
  asksToSend,
  comingUp = [],
  onSaved,
  onClose,
}: {
  replyTimes: BotReplyTimes;
  /** An older computer has no such setting. */
  asksToSend?: boolean;
  comingUp?: MobileBotTask[];
  /** Reads it again. */
  onSaved: () => void;
  onClose: () => void;
}) {
  const { request } = useConnection();
  const [times, setTimes] = useState(replyTimes);
  const [error, setError] = useState<string | null>(null);
  const change = async (typed: BotReplyTimes) => {
    const next = replyTimesSchema.parse(typed);
    setTimes(next);
    setError(null);
    try {
      await request({ type: 'botReplies', times: next });
      onSaved();
    } catch (failure) {
      setTimes(replyTimes);
      setError(failure instanceof Error ? failure.message : 'Could not save that.');
    }
  };
  return (
    <Sheet title="Customize" onClose={onClose}>
      <SheetSection title={REPLY_WORDS.title} footer={REPLY_WORDS.note}>
        <Replies times={times} onChange={(next) => void change(next)} />
        {error && <Note error>{error}</Note>}
      </SheetSection>
      {asksToSend !== undefined && <ShowFirst isOn={asksToSend} onSaved={onSaved} />}
      {comingUp.length > 0 && <ComingUp tasks={comingUp} onSaved={onSaved} />}
    </Sheet>
  );
}
