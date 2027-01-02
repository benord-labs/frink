import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withSavedPictures } from './image-parts';

const CHAT = 'subchat000001';
let root = '';
const folder = () => path.join(root, CHAT);
const picture = (words: string, mediaType = 'image/jpeg') => ({
  mediaType,
  base64Data: Buffer.from(words).toString('base64'),
});
const say = (words: string, pictures?: ReturnType<typeof picture>[]) =>
  withSavedPictures(CHAT, words, pictures, 'attached', (chat) => path.join(root, chat));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'image-parts-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('tells the agent where each picture of a message is saved, in the folder of its chat', () => {
  const said = say('List this.', [picture('one'), picture('two', 'image/webp')]);
  const [words, , , ...files] = said.split('\n');
  expect(words).toBe('List this.');
  expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(['one', 'two']);
  expect(files.map((file) => path.dirname(file))).toEqual([folder(), folder()]);
});

it('keeps one copy when a turn is tried again', () => {
  const first = say('List this.', [picture('one')]);
  expect(say('List this.', [picture('one')])).toBe(first);
  expect(readdirSync(folder())).toHaveLength(1);
});

it('leaves the message as it is without a picture it can save', () => {
  expect(say('Hello')).toBe('Hello');
  expect(say('Hello', [])).toBe('Hello');
  expect(say('Hello', [picture('x', 'image/bmp')])).toBe('Hello');
  rmSync(folder(), { recursive: true });
  writeFileSync(folder(), 'in the way');
  expect(say('Hello', [picture('one')])).toBe('Hello');
});
