// fallow-ignore-file unused-file -- run by `devkit machine run`
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the app under test keeps everything: the one this worktree's `devkit machine` runs. */
export function profileOfApp() {
  const env = execFileSync('devkit', ['machine', 'env'], { encoding: 'utf8' });
  const port = env.match(/PORT='(\d+)'/)[1];
  return join(homedir(), 'Library/Application Support', `Frink Dev-${port}`);
}

/** Every way a password might be written in a file. */
function spellings(password, username) {
  const form = new URLSearchParams({ p: password }).toString().slice(2);
  const plain = [
    password,
    form,
    encodeURIComponent(password),
    password.replaceAll('&', '&amp;'),
    password.replaceAll('&', '\\u0026'),
  ];
  const base64 = [password, `${username}:${password}`].flatMap((text) =>
    // Inside a longer text, base64 starts at one of three offsets. The cut ends hold other letters.
    [0, 1, 2].map((shift) =>
      Buffer.from('x'.repeat(shift) + text)
        .toString('base64')
        .slice(shift ? 4 : 0, -4),
    ),
  );
  const texts = [...new Set([...plain, ...base64])];
  return texts.flatMap((text) => [Buffer.from(text), Buffer.from(text, 'utf16le')]);
}

function* filesIn(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* filesIn(path);
    else if (entry.isFile()) yield path;
  }
}

/** A file's bytes; null when the running app has deleted it meanwhile. */
function bytesOf(path) {
  try {
    assert.ok(statSync(path).size <= 1024 ** 3, `too big to search: ${path}`);
    return readFileSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Every file in a folder, as bytes. */
export const filesUnder = (dir) => [...filesIn(dir)].map(bytesOf).filter(Boolean);

function filesWith(dir, needles) {
  let searched = 0;
  const found = [];
  for (const path of filesIn(dir)) {
    const bytes = bytesOf(path);
    if (!bytes) continue;
    searched += 1;
    if (needles.some((needle) => bytes.includes(needle))) found.push(path);
  }
  return { searched, found };
}

/** Fails when the password is in any file the app wrote: its database, logs, chats, screenshots'
 * folders, browser profile, crash reports, and what the agent heard. A planted copy of each
 * spelling comes first, so an empty result means something. `more` is other text to search. */
export function assertNowhere(password, username, more = []) {
  const profile = profileOfApp();
  const needles = spellings(password, username);
  const planted = mkdtempSync(join(profile, 'planted-'));
  try {
    for (const [index, needle] of needles.entries()) {
      writeFileSync(join(planted, String(index)), Buffer.concat([Buffer.from('a'), needle]));
    }
    assert.equal(filesWith(planted, needles).found.length, needles.length, 'the search is blind');
  } finally {
    rmSync(planted, { recursive: true });
  }
  const { searched, found } = filesWith(profile, needles);
  assert.deepEqual(found, [], 'the password is on disk');
  const told = more.map((text) => Buffer.from(text));
  assert.ok(!told.some((text) => needles.some((needle) => text.includes(needle))), 'it was told');
  const heard = [...filesIn(profile)].filter((path) => path.endsWith('qa-heard.jsonl'));
  assert.ok(heard.length > 0, 'nothing says what the agent heard');
  console.log(`password in 0 of ${searched} files, ${heard.length} of them what the agent heard`);
}

/** What the agent was told, in order: its messages and the text of every tool result. */
export function heardByAgent() {
  const profile = profileOfApp();
  return [...filesIn(profile)]
    .filter((path) => path.endsWith('qa-heard.jsonl'))
    .flatMap((path) => readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse));
}
