import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ChevronDown, ChevronRight, X } from 'lucide-react-native';
import { queueTitle } from '@frink/shared/lib/bot/queue';
import { useAction } from '../../../lib/connection';
import { IconButton } from '../../../ui/button';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { BotWork } from './work';
import type { BotChat } from './use-bot-chat';

/** What the bot has not started yet, on its message box as on the computer. Leave it out when nothing
 * waits: what went wrong with one queue then goes with it, and never shows under a later one. */
function Queue({ bot }: { bot: BotChat }) {
  const t = useTheme();
  const action = useAction();
  const [open, setOpen] = useState(true);
  return (
    <View
      testID="bot-queue"
      style={{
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
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: 12,
        }}
      >
        {open ? (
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
        <ScrollView style={{ maxHeight: 156, borderTopWidth: 1, borderColor: t.border }}>
          {bot.queue.map(({ id, words, when }) => (
            <View
              key={id}
              style={{
                minHeight: 44,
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
                disabled={action.busy}
                // Reads it again also after a refusal: the job has begun by then.
                onPress={() => void action.run({ type: 'botStop', id }).then(bot.refresh)}
              />
            </View>
          ))}
        </ScrollView>
      )}
      {action.error && <Note error>{action.error}</Note>}
    </View>
  );
}

/** The current ask shares the queue's place above the message box. */
export function BotQueue({ bot }: { bot: BotChat }) {
  const t = useTheme();
  const item = bot.asks[0];
  return (
    <>
      {item && (
        <View
          testID="bot-current-ask"
          style={{
            marginBottom: space.sm,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: t.border,
            backgroundColor: t.solidSurface,
            overflow: 'hidden',
          }}
        >
          <ScrollView
            style={{ maxHeight: 280 }}
            contentContainerStyle={{ padding: 12, gap: 6 }}
            keyboardShouldPersistTaps="handled"
          >
            {bot.asks.length > 1 && (
              <Text variant="secondary" color="muted">{`1 of ${bot.asks.length}`}</Text>
            )}
            <BotWork key={`${item.id}:${item.at}`} item={item} eager refresh={bot.refresh} folded />
          </ScrollView>
        </View>
      )}
      {!!bot.queue.length && <Queue bot={bot} />}
    </>
  );
}
