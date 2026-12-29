import { Pressable, View } from 'react-native';
import { localPhotos } from '../../../lib/chat/local-photos';
import { Text } from '../../../ui/text';
import { space, useTheme } from '../../../ui/theme';
import { Picture } from '../picture';
import { AttachmentIcon } from './mention-icon';
import type { Attachment } from './parts';

/** What a conversation's pictures are asked for with, and which of them come unasked. */
export type ChatPictures = { chatId: string; subChatId: string; eager: ReadonlySet<string> };

const ATTACHMENT_WORD = {
  image: 'Image',
  file: 'File',
  text: 'Selected text',
} satisfies Record<Attachment['kind'], string>;

/** What was attached, as the desktop's badge. With `onShow` it is a picture not fetched yet. */
function AttachmentChip({ item, onShow }: { item: Attachment; onShow?: () => void }) {
  const t = useTheme();
  const words = [item.name, item.detail].filter(Boolean).join(' ');
  const chip = (
    <View
      accessibilityLabel={onShow ? undefined : `${ATTACHMENT_WORD[item.kind]}: ${words}`}
      style={{
        maxWidth: 240,
        height: 28,
        paddingHorizontal: space.sm,
        borderRadius: 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: t.accentSoft,
      }}
    >
      <AttachmentIcon item={item} />
      <Text variant="secondary" numberOfLines={1} style={{ flexShrink: 1, fontWeight: '500' }}>
        {item.name}
      </Text>
      {!!item.detail && (
        <Text variant="secondary" color="secondary">
          · {item.detail}
        </Text>
      )}
      {onShow && (
        <Text variant="secondary" color="accent" style={{ fontWeight: '600' }}>
          Show
        </Text>
      )}
    </View>
  );
  if (!onShow) return chip;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show picture: ${words}`}
      onPress={onShow}
      hitSlop={8}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      {chip}
    </Pressable>
  );
}

/** What was attached to a message: pictures as they are, and everything else by name. */
export function Attachments({
  messageId,
  items,
  end,
  pictures: { chatId, subChatId, eager },
}: {
  messageId: string;
  items: Attachment[];
  end: boolean;
  pictures: ChatPictures;
}) {
  if (!items.length) return null;
  const images = items.filter(({ kind }) => kind === 'image');
  const local = localPhotos(messageId, images.length);
  const sourceOf = (item: Attachment) => {
    const uri = local[images.indexOf(item)];
    if (uri) return { type: 'file' as const, uri };
    const { picture } = item;
    return picture ? { type: 'chatPicture' as const, chatId, subChatId, picture } : null;
  };
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
        justifyContent: end ? 'flex-end' : 'flex-start',
      }}
    >
      {items.map((item, index) => {
        const source = sourceOf(item);
        const plain = <AttachmentChip key={`${item.name}-${index}`} item={item} />;
        if (!source) return plain;
        return (
          <Picture
            key={`${source.type === 'file' ? source.uri : source.picture}-${index}`}
            source={source}
            label={item.name}
            caption={item.caption}
            eager={source.type === 'file' || eager.has(source.picture)}
            renderChip={(show) => <AttachmentChip item={item} onShow={show} />}
            missing={plain}
          />
        );
      })}
    </View>
  );
}
