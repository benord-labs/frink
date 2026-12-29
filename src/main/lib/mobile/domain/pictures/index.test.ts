import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import type { MobileMessagePart } from '../../../../../shared/types/remote/mobile';
import { pictureHost, projectPictures, readChatPicture } from './index';
import { projectMentions } from '../projections/mentions';

const SUB = 'subchat0001';
const OTHER = 'subchat0002';
const PNG = Buffer.from('\x89PNG\r\n\x1a\nlamp', 'latin1');
const url = (bytes: Buffer) => `data:image/png;base64,${bytes.toString('base64')}`;
const production = { ...pictureHost };
const at = { subChatId: SUB, messageId: 'message-1', index: 2 };
const page = { url: 'http://localhost:3000/lamps' };
let data: string;
let messages: Record<string, { parts: unknown[] }>;
let live: Record<string, unknown[]>;

const made = (sub: string, name: string) => join(data, 'chat-artifacts', sub, name);
const sent = (sub: string, name: string) => join(data, 'claude-sessions', sub, 'pasted', name);
function put(path: string, bytes: Buffer | string = PNG) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, bytes);
  return { path, width: 4, height: 3, bytes: bytes.length, mime: 'image/png' };
}
/** An artifact as it was saved. */
const artifact = <T extends Pick<ChatArtifact, 'kind'>>(own: T) => ({
  type: 'data-chat-artifact',
  data: { v: 1, id: 'a1', createdAt: 0, page, ...own },
});
const referenceOf = (parts: MobileMessagePart[] | null) =>
  (parts ?? []).map((part) => (part.type === 'attachment' ? (part.picture ?? null) : null));

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'frink-chat-pictures-'));
  messages = {};
  live = {};
  Object.assign(pictureHost, {
    artifactsRoot: () => join(data, 'chat-artifacts'),
    userData: () => data,
    message: (sub: string, id: string) => messages[`${sub}/${id}`] ?? null,
    liveParts: (sub: string, id: string) => live[`${sub}/${id}`] ?? [],
  });
});
afterEach(() => {
  Object.assign(pictureHost, production);
  rmSync(data, { recursive: true, force: true });
});

describe('a picture in a chat', () => {
  it('is named by its file alone, and answered from that name', async () => {
    const view = put(made(SUB, 'abc123.picture.png'));
    const parts = projectPictures(artifact({ kind: 'picture', madeBy: 'Codex', view }), at);
    expect(parts).toEqual([
      {
        type: 'attachment',
        kind: 'image',
        name: 'Picture · Codex',
        picture: 'made:abc123.picture.png',
        caption: 'Made by Codex',
      },
    ]);
    expect(await readChatPicture(SUB, 'made:abc123.picture.png')).toBe(url(PNG));
  });

  it('shows both sides of a proof, every size of a sheet, and nothing of a recording', () => {
    const file = (name: string) => put(made(SUB, name));
    const proof = artifact({
      kind: 'proof',
      before: file('proof1.before.png'),
      after: file('proof1.after.png'),
      regions: [{ x: 0, y: 0, w: 2, h: 2 }],
      changedPct: 12.4,
    });
    expect(projectPictures(proof, at)).toMatchObject([
      { name: 'Before · localhost:3000', picture: 'made:proof1.before.png', caption: 'Before' },
      {
        name: 'After · localhost:3000',
        picture: 'made:proof1.after.png',
        caption: 'After · 12% changed',
      },
    ]);
    const cells = [
      { width: 390, theme: 'dark', view: file('sheet3.view.png') },
      { width: 1280, theme: 'light', view: file('sheet2.view.png') },
      { width: 390, theme: 'light', view: file('sheet1.view.png') },
    ];
    expect(projectPictures(artifact({ kind: 'contact-sheet', cells }), at)).toMatchObject([
      { caption: '390 px · Light', picture: 'made:sheet1.view.png' },
      { caption: '1280 px · Light', picture: 'made:sheet2.view.png' },
      { caption: '390 px · Dark', picture: 'made:sheet3.view.png' },
    ]);
    const recording = artifact({ kind: 'recording', file: file('film01.video.webm') });
    expect(projectPictures(recording, at)).toEqual([]);
  });

  it('has its page’s address under a screenshot, but never the path of a file', () => {
    const view = put(made(SUB, 'abc123.view.png'));
    const under = (url: string) =>
      projectPictures(artifact({ kind: 'screenshot', page: { url }, view, full: view }), at)?.[0]
        .caption;
    expect(under('http://localhost:3000/lamps?sort=new')).toBe('localhost:3000/lamps');
    expect(under('file:///Users/sam/lamps.html')).toBeUndefined();
  });

  it('is a name only when another chat keeps the file, as after a chat was copied', () => {
    const view = put(made(OTHER, 'abc123.view.png'));
    const shot = artifact({ kind: 'screenshot', view, full: view });
    expect(referenceOf(projectPictures(shot, at))).toEqual([null]);
    const token = `@[pasted:4:lamp.png|${sent(OTHER, '1a2b3c4d-lamp.png')}] sell it`;
    expect(projectMentions(token, SUB)[0]).toEqual({
      type: 'attachment',
      kind: 'image',
      name: 'lamp.png',
    });
  });

  it('is found by its place in its message when the message holds it', async () => {
    const parts = [
      { type: 'text', text: 'look' },
      { type: 'file', mimeType: 'image/png', data: PNG.toString('base64') },
      { type: 'data-image', data: { mediaType: 'image/png', base64Data: PNG.toString('base64') } },
      { type: 'data-image', data: { mediaType: 'image/png' } },
    ];
    messages[`${SUB}/message-1`] = { parts };
    expect(referenceOf(projectPictures(parts[1], { ...at, index: 1 }))).toEqual([
      'part:1:message-1',
    ]);
    for (const place of ['part:1:message-1', 'part:2:message-1'])
      expect(await readChatPicture(SUB, place)).toBe(url(PNG));
    for (const place of ['part:0:message-1', 'part:3:message-1', 'part:9:message-1', 'part:x:'])
      expect(await readChatPicture(SUB, place)).toBeNull();
    // The same message asked for in another conversation.
    expect(await readChatPicture(OTHER, 'part:1:message-1')).toBeNull();
  });

  it('is a photo the owner sent the bot, with spaces and accents in its name', async () => {
    const { path } = put(sent(SUB, '1a2b3c4d-lámpara 1:2.png'));
    const [chip] = projectMentions(`@[pasted:4:lámpara.png|${path}] sell it`, SUB);
    expect(chip).toMatchObject({ picture: 'sent:1a2b3c4d-lámpara 1:2.png' });
    expect(await readChatPicture(SUB, 'sent:1a2b3c4d-lámpara 1:2.png')).toBe(url(PNG));
  });
});

describe('a picture Codex made', () => {
  const step = (path: string | null, change = {}) => ({
    type: 'tool-ImageGeneration',
    toolCallId: 'ig:1',
    state: 'output-available',
    output: { path },
    ...change,
  });
  const reference = 'drawn:ig%3A1:message-1';
  const codexFile = (name: string) => join(data, 'codex', 'generated_images', name);

  it('is named by its step, never its path, and answered from the saved reply', async () => {
    const part = step(put(codexFile('desk.png')).path);
    expect(projectPictures(part, at)).toEqual([
      { type: 'attachment', kind: 'image', name: 'Picture', picture: reference },
    ]);
    messages[`${SUB}/message-1`] = { parts: [{ type: 'text', text: 'Here' }, part] };
    expect(await readChatPicture(SUB, reference)).toBe(url(PNG));
    expect(await readChatPicture(OTHER, reference)).toBeNull();
    expect(await readChatPicture(SUB, 'drawn:ig%3A2:message-1')).toBeNull();
  });

  it('is answered while the reply is still being written', async () => {
    live[`${SUB}/message-1`] = [step(put(codexFile('desk.png')).path)];
    expect(await readChatPicture(SUB, reference)).toBe(url(PNG));
  });

  it('stays a plain step until it is saved to a file', () => {
    expect(projectPictures(step(null), at)).toBeNull();
    expect(projectPictures(step('/a.png', { state: 'input-available' }), at)).toBeNull();
    expect(projectPictures(step('/a.png', { state: 'output-error' }), at)).toBeNull();
  });

  it('is nothing when its file is gone, a link, a folder, or no picture', async () => {
    const { path } = put(codexFile('real.png'));
    symlinkSync(path, codexFile('link.png'));
    put(codexFile('notes.png'), 'my notes');
    for (const name of ['gone.png', 'link.png', '.', 'notes.png']) {
      messages[`${SUB}/message-1`] = { parts: [step(codexFile(name))] };
      expect(await readChatPicture(SUB, reference), name).toBeNull();
    }
    for (const broken of ['drawn:', 'drawn:%:message-1', `drawn:${path}:message-1`])
      expect(await readChatPicture(SUB, broken), broken).toBeNull();
  });
});

describe('what a phone may not reach', () => {
  it('is anything outside this conversation', async () => {
    put(made(SUB, 'abc123.view.png'));
    put(made(OTHER, 'abc123.view.png'), Buffer.concat([PNG, Buffer.from('other')]));
    put(sent(SUB, '1a2b3c4d-lamp.png'));
    put(sent(OTHER, '1a2b3c4d-desk.png'));
    put(join(data, 'secret.png'));
    for (const reference of [
      `made:../${OTHER}/abc123.view.png`,
      `made:${made(SUB, 'abc123.view.png')}`,
      'made:../../secret.png',
      'made:abc123.view.png\0',
      'made:',
      `sent:../../${OTHER}/pasted/1a2b3c4d-desk.png`,
      'sent:../../../secret.png',
      'sent:..',
      'sent:',
      `file:${join(data, 'secret.png')}`,
      join(data, 'secret.png'),
      '',
    ])
      expect(await readChatPicture(SUB, reference), reference).toBeNull();
    for (const sub of ['..', '../x', 'short'])
      expect(await readChatPicture(sub, 'made:abc123.view.png'), sub).toBeNull();
  });

  it('is a file that is no picture, whatever it is called', async () => {
    put(sent(SUB, '1a2b3c4d-notes.png'), 'my notes');
    put(made(SUB, 'abc123.video.webm'), 'film');
    expect(await readChatPicture(SUB, 'sent:1a2b3c4d-notes.png')).toBeNull();
    expect(await readChatPicture(SUB, 'made:abc123.video.webm')).toBeNull();
    expect(await readChatPicture(SUB, 'made:gone12.view.png')).toBeNull();
  });

  it('is a link out of the folder, or a folder that is one', async () => {
    const { path } = put(join(data, 'elsewhere', 'abc123.view.png'));
    put(made(SUB, 'real12.view.png'));
    put(sent(SUB, 'real.png'));
    symlinkSync(path, made(SUB, 'abc123.view.png'));
    symlinkSync(path, sent(SUB, '1a2b3c4d-lamp.png'));
    symlinkSync(join(data, 'elsewhere'), join(data, 'chat-artifacts', OTHER));
    expect(await readChatPicture(SUB, 'made:abc123.view.png')).toBeNull();
    expect(await readChatPicture(SUB, 'sent:1a2b3c4d-lamp.png')).toBeNull();
    expect(await readChatPicture(OTHER, 'made:abc123.view.png')).toBeNull();
    // Frink's own folder may itself be reached through a link.
    symlinkSync(data, join(data, 'linked'));
    pictureHost.artifactsRoot = () => join(data, 'linked', 'chat-artifacts');
    expect(await readChatPicture(SUB, 'made:real12.view.png')).toBe(url(PNG));
  });
});
