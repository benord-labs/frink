import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import {
  Camera,
  CircleAlert,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Plus,
  X,
} from 'lucide-react-native';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { OptionRow, Sheet, SheetSection } from './sheet';
import {
  attachmentsSupported,
  type ComposerAttachment,
  type useComposerAttachments,
} from './use-attachments';

export type Attachments = ReturnType<typeof useComposerAttachments>;
export const ACTION = 34;

/** The composer's leading (+): the camera, Photos or Files, each uploaded as soon as it is picked. */
export function AttachButton({
  attachments,
  disabled,
}: {
  attachments: Attachments;
  disabled: boolean;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const inactive = disabled || attachments.full;
  const pick = (picker: () => Promise<void>) => {
    setOpen(false);
    // Let the sheet finish closing before iOS presents the picker over it.
    setTimeout(() => void picker().catch(() => {}), 350);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Attach"
        accessibilityState={{ disabled: inactive }}
        disabled={inactive}
        onPress={() => setOpen(true)}
        hitSlop={5}
        style={({ pressed }) => ({
          width: ACTION,
          height: ACTION,
          borderRadius: ACTION / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: t.fill,
          opacity: inactive ? 0.4 : pressed ? 0.7 : 1,
        })}
      >
        <Plus size={19} color={t.text} strokeWidth={2.1} />
      </Pressable>
      {open && (
        <Sheet title="Attach" onClose={() => setOpen(false)}>
          {attachmentsSupported ? (
            <SheetSection title="Add to your message">
              <OptionRow
                icon={Camera}
                title="Take a photo"
                separator
                onPress={() => pick(attachments.takePhoto)}
              />
              <OptionRow
                icon={ImageIcon}
                title="Photos"
                subtitle="Frink can see the image"
                separator
                onPress={() => pick(attachments.pickPhotos)}
              />
              <OptionRow
                icon={Paperclip}
                title="Files"
                subtitle="Saved on your computer for Frink to read"
                onPress={() => pick(attachments.pickFiles)}
              />
            </SheetSection>
          ) : (
            <View style={{ paddingHorizontal: space.lg }}>
              <Note>Install the latest Frink app on this phone to attach photos and files.</Note>
            </View>
          )}
        </Sheet>
      )}
    </>
  );
}

type TrayItemProps = { item: ComposerAttachment; onRemove: () => void; onRetry: () => void };
const THUMB = 60;

/** A picked photo as itself, dimmed while it uploads; one that failed is tapped to try again. */
function PhotoItem({ item, onRemove, onRetry }: TrayItemProps) {
  const t = useTheme();
  const failed = item.status === 'failed';
  return (
    <View testID="composer-attachment" style={{ width: THUMB, height: THUMB }}>
      <Pressable
        accessibilityRole={failed ? 'button' : 'image'}
        accessibilityLabel={failed ? `Retry ${item.name}. ${item.error ?? ''}` : item.name}
        disabled={!failed}
        onPress={onRetry}
        style={{
          flex: 1,
          borderRadius: radius.md,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: failed ? t.danger : t.border,
          backgroundColor: t.fill,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Image
          accessible={false}
          source={{ uri: item.source.uri }}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            opacity: item.status === 'ready' ? 1 : 0.4,
          }}
        />
        {item.status === 'uploading' && <ActivityIndicator size="small" color={t.text} />}
        {failed && <CircleAlert size={20} color={t.danger} />}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${item.name}`}
        onPress={onRemove}
        hitSlop={{ top: 10, right: 6, bottom: 8, left: 8 }}
        style={({ pressed }) => ({
          position: 'absolute',
          top: 4,
          right: 4,
          width: 20,
          height: 20,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          // Dark on any photo, in both appearances.
          backgroundColor: 'rgba(0,0,0,0.65)',
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <X size={12} color="#FFFFFF" strokeWidth={2.6} />
      </Pressable>
    </View>
  );
}

function FileItem({ item, onRemove, onRetry }: TrayItemProps) {
  const t = useTheme();
  const failed = item.status === 'failed';
  const Icon = failed ? CircleAlert : FileText;
  return (
    <View
      testID="composer-attachment"
      style={{
        height: 32,
        maxWidth: 230,
        paddingLeft: 10,
        borderRadius: radius.pill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: failed ? t.dangerSoft : t.fill,
      }}
    >
      {item.status === 'uploading' ? (
        <ActivityIndicator size="small" color={t.muted} />
      ) : (
        <Icon size={14} color={failed ? t.danger : t.secondary} />
      )}
      <Pressable
        accessibilityRole={failed ? 'button' : undefined}
        accessibilityLabel={failed ? `Retry ${item.name}. ${item.error ?? ''}` : item.name}
        disabled={!failed}
        onPress={onRetry}
        style={{ flexShrink: 1 }}
      >
        <Text variant="secondary" numberOfLines={1} color={failed ? 'danger' : 'text'}>
          {failed ? `Retry · ${item.name}` : item.name}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${item.name}`}
        onPress={onRemove}
        hitSlop={8}
        style={({ pressed }) => ({ paddingRight: 10, paddingLeft: 2, opacity: pressed ? 0.6 : 1 })}
      >
        <X size={14} color={t.muted} strokeWidth={2.2} />
      </Pressable>
    </View>
  );
}

export function AttachmentTray({ attachments }: { attachments: Attachments }) {
  if (!attachments.items.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      {attachments.items.map((item) => {
        const Item = item.source.kind === 'image' ? PhotoItem : FileItem;
        return (
          <Item
            key={item.key}
            item={item}
            onRemove={() => attachments.remove(item.key)}
            onRetry={() => attachments.retry(item.key)}
          />
        );
      })}
    </View>
  );
}
