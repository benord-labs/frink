import { randomUUID } from 'node:crypto';
import { nativeImage } from 'electron';
import type { BriefLook, LookArea, LookTarget } from '../../../../shared/types/brief';
import { type EncodableImage, toComposerCopy, toUserCopy } from '../../chat-artifacts/encode';

/** A picture of the screen, only ever in memory until it is sent. */
export type Picture = {
  id: string;
  /** What is shown and sent. */
  jpeg: Buffer;
  /** The same picture at the screen's own size, so a part cut out of it stays readable. */
  detail: Buffer;
  /** The chat tab the person had chosen when it was taken. */
  picked: string | null;
  /** Read once, so where it goes never changes while the person types. */
  targets?: Promise<LookTarget[]>;
};

/** The last one is on show. One given back by Undo waits under a newer one. */
let pictures: Picture[] = [];
let problem: BriefLook['problem'] = null;

const encode = (image: EncodableImage) => ({
  jpeg: toComposerCopy(image).bytes,
  detail: toUserCopy(image).bytes,
});

/** Puts a new picture on show, in place of the one there: its words and its chat stay. */
export function showPicture(image: EncodableImage, picked: string | null): void {
  const current = pictures.at(-1) ?? { id: randomUUID(), picked };
  pictures = [...pictures.slice(0, -1), { ...current, ...encode(image) }];
  problem = null;
}

export function showProblem(next: NonNullable<BriefLook['problem']>): void {
  problem = next;
}

export const readPictures = () => ({ picture: pictures.at(-1) ?? null, problem });
export const findPicture = (id: string) => pictures.find((picture) => picture.id === id);
/** The panel stays open while there is a picture, or a reason there is none. */
export const isLooking = () => pictures.length > 0 || problem !== null;

export function removePicture(id: string): void {
  pictures = pictures.filter((picture) => picture.id !== id);
}

/** Back on show after Undo or a refusal. */
export function giveBack(picture: Picture): void {
  if (!findPicture(picture.id)) pictures = [picture, ...pictures];
}

/** Forgets every picture not being sent. True when there was something to forget. */
export function dropPictures(): boolean {
  const had = isLooking();
  pictures = [];
  problem = null;
  return had;
}

/** Keeps only one part of a picture. */
export function cropPicture(
  id: string,
  area: LookArea,
  decode: (jpeg: Buffer) => EncodableImage = (jpeg) => nativeImage.createFromBuffer(jpeg),
): void {
  const picture = findPicture(id);
  if (!picture) return;
  const image = decode(picture.detail);
  const { width, height } = image.getSize();
  const x = Math.floor(area.x * width);
  const y = Math.floor(area.y * height);
  const part = image.crop({
    x,
    y,
    width: Math.max(1, Math.min(Math.round(area.width * width), width - x)),
    height: Math.max(1, Math.min(Math.round(area.height * height), height - y)),
  });
  pictures = pictures.map((kept) => (kept.id === id ? { ...kept, ...encode(part) } : kept));
}
