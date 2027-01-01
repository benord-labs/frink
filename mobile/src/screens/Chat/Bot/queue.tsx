import { useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { ChevronDown, ChevronRight, X } from 'lucide-react-native';
import { queueTitle } from '@frink/shared/lib/bot/queue';
import { useAction } from '../../../lib/connection';
import { useSettled } from '../../../lib/use-settled';
import { IconButton } from '../../../ui/button';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Sheet } from '../Composer/sheet';
import { Note } from '../note';
import { BotWork, leastAskHeight } from './work';
import type { BotChat } from './use-bot-chat';

/** Its first line, and the border around it. */
const QUEUE_LINE = 46;
/** One job in it. */
const ROW = 44;
/** What went wrong, under it. */
const ERROR_LINE = 44;

/** The jobs that wait, each with its Remove. */
function Jobs({ bot, action }: { bot: BotChat; action: ReturnType<typeof useAction> }) {
  const settled = useSettled(bot.queue.map(({ id }) => id).join(), true);
  return (
    <>
      {bot.queue.map(({ id, words, when }) => (
        <View
          key={id}
          style={{
            minHeight: ROW,
            flexDirection: 'row',
            alignItems: 'center',
            paddingLeft: 14,
            paddingRight: 6,
          }}
        >
          <Text variant="secondary" numberOfLines={1} style={{ flex: 1 }}>
            {words}
          </Text>
          {when && (
            <Text variant="label" color="muted" style={{ paddingHorizontal: space.sm }}>
              {when}
            </Text>
          )}
          <IconButton
            icon={X}
            label={`Remove from queue: ${words}`}
            disabled={action.busy || !settled}
            // Reads it again also after a refusal: the job has begun by then.
            onPress={() => void action.run({ type: 'botStop', id }).then(bot.refresh)}
          />
        </View>
      ))}
    </>
  );
}

/** What the bot has not started yet, on its message box as on the computer. Leave it out when nothing
 * waits: what went wrong with one queue then goes with it, and never shows under a later one. */
function Queue({ bot }: { bot: BotChat }) {
  const t = useTheme();
  const action = useAction();
  const [open, setOpen] = useState(true);
  // Squeezed down to its first line, it shows its jobs in a sheet instead.
  const [listHeight, setListHeight] = useState<number>();
  const [inSheet, setInSheet] = useState(false);
  const justOpened = useRef(false);
  const isSqueezed = open && listHeight !== undefined && listHeight < ROW;
  const showSheet = () => {
    Keyboard.dismiss();
    setInSheet(true);
  };
  const toggle = () => {
    // Before it is measured there may be no room either, and the sheet shows them all the same.
    if (open && (listHeight ?? 0) < ROW) return showSheet();
    justOpened.current = !open;
    setOpen(!open);
  };
  return (
    <View
      testID="bot-queue"
      style={{
        // Gives way before what is asked does, down to its first line.
        flexShrink: 1000,
        minHeight: QUEUE_LINE + (action.error ? ERROR_LINE : 0),
        marginBottom: space.sm,
        borderRadius: radius.xl,
        borderWidth: 1,
        borderColor: t.border,
        backgroundColor: t.solidSurface,
        overflow: 'hidden',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open && !isSqueezed }}
        onPress={toggle}
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: 12,
        }}
      >
        {open && !isSqueezed ? (
          <ChevronDown size={16} color={t.muted} />
        ) : (
          <ChevronRight size={16} color={t.muted} />
        )}
        <Text variant="secondary" color="muted">
          {queueTitle(bot.queue.length, bot.look.name)}
        </Text>
      </Pressable>
      {open && (
        // About three and a half rows, so it shows that there is more.
        <ScrollView
          onLayout={({ nativeEvent }) => {
            const { height } = nativeEvent.layout;
            setListHeight(height);
            if (justOpened.current && height < ROW) showSheet();
            justOpened.current = false;
          }}
          style={{ flexGrow: 0, maxHeight: 156, borderTopWidth: 1, borderColor: t.border }}
        >
          <Jobs bot={bot} action={action} />
        </ScrollView>
      )}
      {action.error && <Note error>{action.error}</Note>}
      {inSheet && (
        <Sheet
          title={queueTitle(bot.queue.length, bot.look.name)}
          onClose={() => setInSheet(false)}
        >
          <View>
            <Jobs bot={bot} action={action} />
            {action.error && <Note error>{action.error}</Note>}
          </View>
        </Sheet>
      )}
    </View>
  );
}

const ASK_PADDING = 12;

/** The room the message box must leave for what stands on it. */
export function queueRoom(bot: BotChat, fontScale: number) {
  const ask = bot.asks.length
    ? leastAskHeight(fontScale, bot.asks.length > 1) + 2 * ASK_PADDING + space.sm
    : 0;
  return ask + (bot.queue.length ? QUEUE_LINE + space.sm : 0);
}

/** The current ask shares the queue's place above the message box. */
export function BotQueue({ bot }: { bot: BotChat }) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const item = bot.asks[0];
  return (
    <>
      {item && (
        <View
          testID="bot-current-ask"
          style={{
            flexShrink: 1,
            minHeight: leastAskHeight(fontScale, bot.asks.length > 1) + 2 * ASK_PADDING,
            marginBottom: space.sm,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: t.border,
            backgroundColor: t.solidSurface,
            overflow: 'hidden',
          }}
        >
          <View style={{ flexShrink: 1, padding: ASK_PADDING, gap: 6 }}>
            {bot.asks.length > 1 && (
              <Text variant="secondary" color="muted">{`1 of ${bot.asks.length}`}</Text>
            )}
            <BotWork key={`${item.id}:${item.at}`} item={item} eager refresh={bot.refresh} folded />
          </View>
        </View>
      )}
      {!!bot.queue.length && <Queue bot={bot} />}
    </>
  );
}
