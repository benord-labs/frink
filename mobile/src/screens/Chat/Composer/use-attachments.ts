import { requireOptionalNativeModule } from 'expo';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { ImagePickerResult } from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Platform } from 'react-native';
import { MOBILE_MAX_ATTACHMENTS } from '@frink/shared/types/remote/mobile';
import { uploadAttachment } from '../../../lib/api';
import { useConnection } from '../../../lib/connection';
import { longEdgeResize } from '../../../lib/long-edge';
import { tell } from '../../../ui/tell';

export type ComposerAttachment = {
  key: string;
  name: string;
  kind: 'image' | 'file';
  status: 'uploading' | 'ready' | 'failed';
  /** Set once the computer has stored it. */
  id?: string;
  error?: string;
  source: Picked;
};

type Picked = { uri: string; name: string; mimeType?: string | null; kind: 'image' | 'file' };
type Target = { chatId: string; subChatId: string };
type EnsureTarget = () => Promise<Target | undefined> | undefined;

// Formats Claude accepts as-is. Anything else (HEIC, oversized) is re-encoded first.
const PASSTHROUGH_IMAGE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** The computer's image cap; a larger photo is resized rather than refused. */
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** The link refuses more than eight requests at a time, and the chat's own reads need some. */
const UPLOADS_AT_ONCE = 3;

/** The pickers are native: an older build can still load this JS, so they load lazily and
 *  attaching is offered only when the installed build has them. */
export const attachmentsSupported =
  Platform.OS === 'web' ||
  ['ExponentImagePicker', 'ExpoDocumentPicker', 'ExpoImageManipulator'].every(
    (name) => requireOptionalNativeModule(name) !== null,
  );

let sequence = 0;
const nextKey = () => `attachment-${Date.now()}-${sequence++}`;

type ImageAsset = {
  uri: string;
  width?: number;
  height?: number;
  mimeType?: string | null;
  fileSize?: number | null;
  name: string;
};

function fitsAsIs({ mimeType, fileSize }: ImageAsset): boolean {
  return !!mimeType && PASSTHROUGH_IMAGE.has(mimeType) && (fileSize ?? Infinity) <= IMAGE_MAX_BYTES;
}

/** Photos that already fit go up untouched; the rest become a 2048px JPEG. Never ask the picker
 *  for base64 — iOS re-encodes full-resolution photos and stalls the composer. */
async function prepareImage(asset: ImageAsset): Promise<Picked> {
  if (fitsAsIs(asset)) {
    return { uri: asset.uri, name: asset.name, mimeType: asset.mimeType, kind: 'image' };
  }
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const context = ImageManipulator.manipulate(asset.uri);
  const resize = longEdgeResize(asset);
  if (resize) context.resize(resize);
  const saved = await (
    await context.renderAsync()
  ).saveAsync({
    compress: 0.85,
    format: SaveFormat.JPEG,
  });
  const name = `${asset.name.replace(/\.[^.]+$/, '')}.jpg`;
  return { uri: saved.uri, name, mimeType: 'image/jpeg', kind: 'image' };
}

/** The blank composer creates its destination lazily, shared by all picked files. */
async function requireTarget(target: Target | null, ensureTarget?: EnsureTarget) {
  if (target) return target;
  if (!(await ensureTarget?.())) throw new Error('Could not prepare the chat. Tap to retry.');
  // The target-change effect resets upload ownership. Let React publish it before sending bytes.
  return undefined;
}

function releaseUpload(
  live: Map<string, AbortController>,
  key: string,
  controller: AbortController,
) {
  // An aborted upload must not remove the controller of its replacement.
  if (live.get(key) === controller) live.delete(key);
}

function uploadFailure(error: unknown): Partial<ComposerAttachment> {
  return { status: 'failed', error: error instanceof Error ? error.message : 'Could not upload.' };
}

function startPendingUploads(
  items: ComposerAttachment[],
  live: Map<string, AbortController>,
  upload: (key: string, source: Picked) => Promise<void>,
) {
  const unsettled = items.filter((item) => item.status === 'uploading');
  const next = unsettled.filter((item) => !live.has(item.key));
  const free = UPLOADS_AT_ONCE - (unsettled.length - next.length);
  for (const item of next.slice(0, Math.max(free, 0))) void upload(item.key, item.source);
}

function targetIsReady(targetKey: string, itemsTargetKey: string, ensureTarget?: EnsureTarget) {
  return itemsTargetKey === targetKey && Boolean(targetKey || ensureTarget);
}

function resetAttachments(
  items: ComposerAttachment[],
  retainPicked: boolean,
): ComposerAttachment[] {
  return retainPicked
    ? items.map((item) => ({ ...item, status: 'uploading', id: undefined, error: undefined }))
    : [];
}

function attachmentState(items: ComposerAttachment[], targetMatches: boolean) {
  // Ids belong only to the destination that stored them, in pick order.
  const files = targetMatches
    ? items.flatMap(({ status, id, name, kind, source }) =>
        status === 'ready' && id ? [{ id, name, kind, uri: source.uri }] : [],
      )
    : [];
  return {
    files: files.map(({ id, name, kind }) => ({ id, name, kind })),
    /** Where the photos among them are on this phone. */
    photos: files.flatMap(({ kind, uri }) => (kind === 'image' ? [uri] : [])),
    ids: files.map(({ id }) => id),
    uploading:
      items.some((item) => item.status === 'uploading') || (items.length > 0 && !targetMatches),
    failed: items.some((item) => item.status === 'failed'),
    full: items.length >= MOBILE_MAX_ATTACHMENTS,
  };
}

function useAttachmentUpload(
  target: Target | null,
  ensureTarget: EnsureTarget | undefined,
  live: RefObject<Map<string, AbortController>>,
  patch: (key: string, next: Partial<ComposerAttachment>) => void,
) {
  const { connection } = useConnection();
  const targetRef = useRef(target);
  targetRef.current = target;
  const ensureRef = useRef(ensureTarget);
  ensureRef.current = ensureTarget;

  return useCallback(
    async (key: string, source: Picked) => {
      if (!connection) return;
      const controller = new AbortController();
      live.current.set(key, controller);
      patch(key, { status: 'uploading', error: undefined });
      const update = (next: Partial<ComposerAttachment>) => {
        if (!controller.signal.aborted) patch(key, next);
      };
      try {
        const target = await requireTarget(targetRef.current, ensureRef.current);
        if (!target || controller.signal.aborted) {
          releaseUpload(live.current, key, controller);
          return;
        }
        // A settled upload keeps its key until the target resets: its result is only queued state,
        // and an effect flushed before that lands would still see 'uploading' and send it again.
        const stored = await uploadAttachment(connection, target, source, controller.signal);
        update({ status: 'ready', id: stored.id, kind: stored.kind });
      } catch (error) {
        update(uploadFailure(error));
      }
    },
    [connection, patch],
  );
}

const preparePhotos = ({ canceled, assets }: ImagePickerResult): Promise<Picked[]> =>
  Promise.all(
    (canceled ? [] : assets).map((asset, index) =>
      prepareImage({ ...asset, name: asset.fileName ?? `photo-${index + 1}.jpg` }),
    ),
  );

async function prepareFile({ uri, name, mimeType, size }: DocumentPickerAsset): Promise<Picked> {
  // An image picked from Files is still an image: size it for the model like a photo.
  if (mimeType?.startsWith('image/')) return prepareImage({ uri, name, mimeType, fileSize: size });
  return { uri, name, mimeType, kind: 'file' };
}

/** The camera, and how its refusal is told. Tests change it; production keeps the defaults. */
export const cameraHost = {
  mayUse: async (): Promise<boolean> => {
    const ImagePicker = await import('expo-image-picker');
    return (await ImagePicker.requestCameraPermissionsAsync()).granted;
  },
  take: async (): Promise<ImagePickerResult> => {
    const ImagePicker = await import('expo-image-picker');
    return ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  },
  tell,
};

/** The ways to choose something, each handing what was chosen to `add`. */
function usePickers(add: (picked: Picked[]) => void, count: number) {
  const takePhoto = useCallback(async () => {
    if (await cameraHost.mayUse()) return add(await preparePhotos(await cameraHost.take()));
    cameraHost.tell('No camera', 'Allow the camera for Frink in Settings to take one.');
  }, [add]);

  const pickPhotos = useCallback(async () => {
    const ImagePicker = await import('expo-image-picker');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: Math.max(MOBILE_MAX_ATTACHMENTS - count, 1),
      quality: 1,
      base64: false,
    });
    add(await preparePhotos(result));
  }, [add, count]);

  const pickFiles = useCallback(async () => {
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (result.canceled) return;
    add(await Promise.all(result.assets.map(prepareFile)));
  }, [add]);

  return { takePhoto, pickPhotos, pickFiles };
}

/** Picked, prepared and uploaded attachments for one conversation's composer. */
export function useComposerAttachments(
  target: Target | null,
  {
    retainPicked = false,
    ensureTarget,
  }: {
    retainPicked?: boolean;
    ensureTarget?: EnsureTarget;
  } = {},
) {
  const { connection } = useConnection();
  const [items, setItems] = useState<ComposerAttachment[]>([]);
  const targetKey = target ? `${target.chatId}:${target.subChatId}` : '';
  const [itemsTargetKey, setItemsTargetKey] = useState(targetKey);
  const live = useRef(new Map<string, AbortController>());
  // A blank conversation keeps local picks when its project changes, but uploaded ids never move.
  useEffect(() => {
    const uploads = live.current;
    setItemsTargetKey(targetKey);
    setItems((current) => resetAttachments(current, retainPicked));
    return () => {
      for (const controller of uploads.values()) controller.abort();
      uploads.clear();
    };
  }, [targetKey, retainPicked]);

  const patch = useCallback((key: string, next: Partial<ComposerAttachment>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...next } : item)));
  }, []);

  const upload = useAttachmentUpload(target, ensureTarget, live, patch);

  const canUpload = targetIsReady(targetKey, itemsTargetKey, ensureTarget);
  useEffect(() => {
    if (!connection || !canUpload) return;
    startPendingUploads(items, live.current, upload);
  }, [items, canUpload, connection, upload]);

  const add = useCallback(
    (picked: Picked[]) => {
      const room = MOBILE_MAX_ATTACHMENTS - items.length;
      const accepted = picked.slice(0, Math.max(room, 0)).map((source) => ({
        key: nextKey(),
        name: source.name,
        kind: source.kind,
        status: 'uploading' as const,
        source,
      }));
      setItems((current) => [...current, ...accepted]);
    },
    [items.length],
  );

  const pickers = usePickers(add, items.length);

  const remove = useCallback((key: string) => {
    live.current.get(key)?.abort();
    setItems((current) => current.filter((item) => item.key !== key));
  }, []);

  const retry = useCallback(
    (key: string) => {
      const item = items.find((candidate) => candidate.key === key);
      if (item) void upload(key, item.source);
    },
    [items, upload],
  );

  const clear = useCallback(() => setItems([]), []);

  return {
    items,
    ...attachmentState(items, itemsTargetKey === targetKey),
    add,
    ...pickers,
    remove,
    retry,
    clear,
  };
}
