import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { nativeImage } from 'electron';
import log from 'electron-log';
import type { ChatArtifact } from '../../../../shared/types/chat-artifacts';
import type { publishChatArtifact } from '../../chat-artifacts';
import { toModelView } from '../../chat-artifacts/encode';
import { writeArtifactFile } from '../../chat-artifacts/store';
import { type BrowserToolContext, CARD_NOT_SHOWN } from '../browser-tools/runtime';

type Kept = { artifact: ChatArtifact; path: string; model: Buffer };

/** `madeBy` names the provider for the owner. */
type Sender = { id: string; madeBy: string };

const NOT_OPENED = 'A picture it made could not be opened, so it is missing here.';

/** Copies a picture into the chat's own folder, where browser_act may upload it from. The name goes
 * by what is in it, so one that is handed over again stays one file. */
async function keepPicture(subChatId: string, source: string, sender: Sender): Promise<Kept> {
  const bytes = await readFile(source);
  const image = nativeImage.createFromBuffer(bytes);
  const { width, height } = image.getSize();
  if (!width || !height) throw new Error('The picture could not be opened.');
  const id = createHash('sha256').update(sender.id).update(bytes).digest('hex').slice(0, 24);
  const meta = { width, height, mime: 'image/png' as const };
  const view = await writeArtifactFile(subChatId, `${id}.picture.png`, bytes, meta);
  const artifact: ChatArtifact = {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'picture',
    madeBy: sender.madeBy,
    view,
  };
  return { artifact, path: view.path, model: toModelView(image, width).bytes };
}

/** Copies a sub-agent's pictures into the chat that asked. Unless they are there already, it also
 * shows them, to the owner as cards and to the agent; `shown` is false while any is still missing. */
export async function handOverPictures(
  ctx: BrowserToolContext,
  publish: typeof publishChatArtifact,
  sender: Sender,
  { pictures, picturesShown }: { pictures: string[]; picturesShown: boolean },
) {
  const kept: Kept[] = [];
  const notes: string[] = [];
  for (const source of pictures) {
    try {
      kept.push(await keepPicture(ctx.subChatId, source, sender));
    } catch (error) {
      log.warn('[ask_agent] a picture could not be handed over:', error);
      notes.push(NOT_OPENED);
    }
  }
  const paths = kept.map(({ path }) => path);
  if (picturesShown) return { paths, images: [], notes, shown: true };
  const cards = kept.map(({ artifact }) => publish(ctx.executionId, ctx.subChatId, artifact));
  if (cards.includes(false)) notes.push(CARD_NOT_SHOWN);
  const images = kept.map(({ model }) => ({ bytes: model, mimeType: 'image/jpeg' as const }));
  return { paths, images, notes, shown: notes.length === 0 };
}
