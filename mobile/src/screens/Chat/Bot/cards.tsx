import type { ReactNode } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { ArrowUpRight, Check, Image as ImageIcon } from 'lucide-react-native';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import { useOverview } from '../../../lib/overview';
import { tell } from '../../../ui/tell';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { AppIcon } from '../../Chats/apps-row';
import { Picture } from '../picture';
import { BotChip } from './bubble';
import { appNews, resultLink } from './words';

const CARD_WIDTH = 340;
const CARD_RADIUS = 20;

/** An app taps the bot on the shoulder: its icon, its name, and what it wants. */
export function AppLine({ item }: { item: MobileBotItem }) {
  const { data } = useOverview();
  const { app } = item;
  if (!app) return null;
  const known = data?.apps?.find(({ id }) => id === app.id);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: 2,
        paddingTop: 6,
      }}
    >
      <AppIcon app={known ?? { id: app.id, hasIcon: false }} size={20} />
      <Text variant="secondary" color="muted" style={{ flexShrink: 1 }}>
        <Text variant="secondary" style={{ fontWeight: '600' }}>
          {app.name}
        </Text>
        {` ${appNews(item)}`}
      </Text>
    </View>
  );
}

const GONE = 'There’s a picture. See it on your computer.';

/** A job's picture by itself. */
export function JobPicture({ item, eager }: { item: MobileBotItem; eager: boolean }) {
  return (
    <Picture
      source={{ type: 'botPicture', id: item.id }}
      label={item.title}
      openLabel={numbered('Open picture', item)}
      eager={eager}
      renderChip={(show) => <BotChip onPress={show}>Show picture</BotChip>}
      missing={
        <Text variant="secondary" color="muted">
          {GONE}
        </Text>
      }
    />
  );
}

/** A tile's room, for what stands in for a picture there. */
function Tile({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View
      style={{
        width: 80,
        minHeight: 80,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.md,
        backgroundColor: t.fill,
      }}
    >
      {children}
    </View>
  );
}

/** Which of several photos it is, for a screen reader. */
const numbered = (words: string, { photoCount = 1 }: MobileBotItem, index = 0) =>
  photoCount > 1 ? `${words} ${index + 1} of ${photoCount}` : undefined;

function TilePicture({
  item,
  index,
  eager,
}: {
  item: MobileBotItem;
  index?: number;
  eager: boolean;
}) {
  const t = useTheme();
  return (
    <Picture
      source={{ type: 'botPicture', id: item.id, index }}
      label={item.title}
      openLabel={numbered('Open picture', item, index)}
      fit="tile"
      eager={eager}
      renderChip={(show) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={numbered('Show picture', item, index) ?? 'Show picture'}
          onPress={show}
        >
          <Tile>
            <ImageIcon size={22} color={t.muted} />
          </Tile>
        </Pressable>
      )}
      missing={
        <Tile>
          <Text variant="label" color="muted" style={{ fontWeight: '400', textAlign: 'center' }}>
            {GONE}
          </Text>
        </Tile>
      }
    />
  );
}

/** How many photos of one piece of news are fetched unasked. */
const EAGER_PHOTOS = 4;

/** The photos that came with news: the first as it is, and the rest as tiles under it. */
export function NewsPhotos({ item, eager }: { item: MobileBotItem; eager: boolean }) {
  const rest = Array.from({ length: (item.photoCount ?? 1) - 1 }, (_, index) => index + 1);
  return (
    <>
      <JobPicture item={item} eager={eager} />
      {rest.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {rest.map((index) => (
            <TilePicture
              key={index}
              item={item}
              index={index}
              eager={eager && index < EAGER_PHOTOS}
            />
          ))}
        </View>
      )}
    </>
  );
}

/** What a job will send, so a yes is to exactly that: its picture beside its words, never cut short.
 * An outline, so they don't look like the bot's own. */
export function AskPreview({ item, eager }: { item: MobileBotItem; eager: boolean }) {
  const t = useTheme();
  const { preview, hasPicture } = item;
  if (!preview && !hasPicture) return null;
  return (
    <View
      style={{
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.md,
        padding: space.sm,
        borderRadius: CARD_RADIUS,
        borderWidth: 1,
        borderColor: t.border,
      }}
    >
      {hasPicture && <TilePicture item={item} eager={eager} />}
      {preview && (
        <Text
          testID="bot-preview"
          variant="row"
          selectable
          style={{ flexShrink: 1, fontWeight: '400', paddingHorizontal: 6, paddingVertical: 4 }}
        >
          {preview}
        </Text>
      )}
    </View>
  );
}

function SeeIt({ link }: { link: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="See it"
      onPress={() => void Linking.openURL(link).catch(() => tell('Couldn’t open this page', link))}
      hitSlop={12}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text variant="secondary" color="accent" style={{ fontWeight: '600' }}>
        See it
      </Text>
      <ArrowUpRight size={15} color={t.accent} strokeWidth={2.2} />
    </Pressable>
  );
}

/** What a job left behind: its picture, and where to see it for yourself. Its title is what the bot was
 * asked to do, so here it would read as an order to the owner. */
export function ResultCard({ item, eager }: { item: MobileBotItem; eager: boolean }) {
  const t = useTheme();
  const { id, title, hasPicture } = item;
  const link = resultLink(item);
  if (!hasPicture && !link) return null;
  const inset = { paddingHorizontal: space.lg, paddingTop: space.md };
  return (
    <View
      testID={`bot-result-${id}`}
      style={{
        alignSelf: 'stretch',
        maxWidth: CARD_WIDTH,
        borderRadius: CARD_RADIUS,
        overflow: 'hidden',
        backgroundColor: t.fill,
      }}
    >
      {hasPicture && (
        <Picture
          source={{ type: 'botPicture', id }}
          label={title}
          fit="card"
          eager={eager}
          renderChip={(show) => (
            <View style={{ ...inset, alignItems: 'flex-start' }}>
              <BotChip onPress={show}>Show picture</BotChip>
            </View>
          )}
          missing={
            <Text variant="secondary" color="muted" style={inset}>
              {GONE}
            </Text>
          }
        />
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
        }}
      >
        <Check size={16} color={t.muted} strokeWidth={2.2} />
        <Text variant="row" color="muted" style={{ flex: 1, marginLeft: space.sm - space.md }}>
          Done
        </Text>
        {link && <SeeIt link={link} />}
      </View>
    </View>
  );
}
