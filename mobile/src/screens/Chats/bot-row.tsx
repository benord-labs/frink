import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { BOT_COLOUR_HEX } from '@frink/shared/lib/bot/character';
import { knownBotProfile } from '@frink/shared/types/bot';
import type { MobileBot } from '@frink/shared/types/remote/mobile-bot';
import { useConnection } from '../../lib/connection';
import { useRootNavigation } from '../../navigation/routes';
import { BotCharacter } from '../../ui/BotCharacter';
import { tell } from '../../ui/tell';
import { Text } from '../../ui/text';
import { radius, useTheme } from '../../ui/theme';

const STATE_WORDS: Record<MobileBot['status'], string> = {
  idle: '',
  working: 'working',
  needs_you: '',
  asleep: 'asleep',
};

/** The bot, above every chat: its face, the last thing it said, and a dot that is amber when it needs
 * the person and in the accent when it has news. */
export function BotRow({ bot }: { bot: MobileBot }) {
  const t = useTheme();
  const root = useRootNavigation();
  const { request } = useConnection();
  const [opening, setOpening] = useState(false);
  const { status, unread, lastLine } = bot;
  // A computer with an older Frink sends the status alone.
  const needsYou = bot.needsYou || status === 'needs_you';
  const look = knownBotProfile(bot.profile);
  /** Its chat is made the first time, here as on the computer. */
  async function open() {
    if (opening) return;
    setOpening(true);
    try {
      const id = bot.chatId ?? (await request({ type: 'botHome' })).chatId;
      root.navigate('Chat', { id, bot: true });
    } catch (error) {
      tell(`Couldn’t reach ${look.name}`, error instanceof Error ? error.message : '');
    } finally {
      setOpening(false);
    }
  }
  return (
    <Pressable
      testID="bot-row"
      accessibilityRole="button"
      accessibilityLabel={[
        look.name,
        STATE_WORDS[status],
        needsYou ? 'needs you' : unread && 'something new',
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={() => void open()}
      style={({ pressed }) => ({
        marginTop: 14,
        minHeight: 72,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingLeft: 14,
        paddingRight: 16,
        paddingVertical: 12,
        borderRadius: radius.xl,
        // Its own colour, faint enough to read on.
        backgroundColor: `${BOT_COLOUR_HEX[look.colour]}${t.dark ? '1f' : '33'}`,
        opacity: pressed || opening ? 0.7 : 1,
      })}
    >
      <BotCharacter look={look} mood={status} size={44} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text variant="headline" numberOfLines={1}>
          {look.name}
        </Text>
        <Text variant="secondary" color="secondary" numberOfLines={1}>
          {lastLine ?? 'Say hi'}
        </Text>
      </View>
      {(needsYou || unread) && (
        <View
          testID={needsYou ? 'bot-needs-you' : 'bot-news'}
          style={{
            width: 11,
            height: 11,
            borderRadius: 6,
            backgroundColor: needsYou ? t.attention : t.accent,
          }}
        />
      )}
    </Pressable>
  );
}
