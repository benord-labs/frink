import type { MobileMessage, MobileMessagePart } from '@frink/shared/types/remote/mobile';

/** A lamp on a table, drawn in the asked size, as the computer would answer a picture. */
export function lampPicture(width: number, height: number, wall = 'dfe7dc') {
  const table = height * 0.76;
  const lamp = `translate(${width / 2 - 100} ${table - 180})`;
  return `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'><rect width='100%25' height='100%25' fill='%23${wall}'/><rect y='${table}' width='100%25' height='100%25' fill='%23b98f6a'/><g transform='${lamp}'><path d='M50 10h100l34 90H16z' fill='%23f0b64a'/><path d='M96 100h8v78h-8z' fill='%23514438'/><ellipse cx='100' cy='182' rx='46' ry='9' fill='%23514438'/></g></svg>`;
}

/** An attachment part of a picture; without `picture` it is as an older computer sends it. */
export const pictureChip = (name: string, picture?: string): MobileMessagePart => ({
  type: 'attachment',
  kind: 'image',
  name,
  ...(picture && { picture }),
});

export const reply = (id: string, ...parts: MobileMessagePart[]): MobileMessage => ({
  id,
  role: 'assistant',
  text: '',
  parts,
});

export const own = (id: string, text: string, ...parts: MobileMessagePart[]): MobileMessage => ({
  id,
  role: 'user',
  text,
  parts: [...parts, { type: 'text', text }],
});
