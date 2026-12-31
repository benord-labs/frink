import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { z } from 'zod';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BotFile } from '../../../../shared/types/bot';
import { type EncodableImage, toModelView } from '../../chat-artifacts';
import { isSubChatArtifactPath, writeArtifactFile } from '../../chat-artifacts/store';
import { readTranscriptTail } from '../../db/repos/sub-chat-messages';
import { createId } from '../../db/utils';
import { botHost } from '../host';
import { type BotChat, type BotJobRow, getJob, isJobChat, shownJobs } from '../store';
import { homeHost } from './host';
import { readHome } from './store';

const FILES_SHOWN = 200;
const MESSAGES_READ = 200;
const HOST = 'frink-attachment://bot';

const MIME = new Map([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.webm', 'video/webm'],
  ['.mp4', 'video/mp4'],
]);
const mimeOf = (path: string): string | undefined => MIME.get(extname(path).toLowerCase());

function kindOf(path: string): BotFile['kind'] {
  const mime = mimeOf(path);
  if (!mime) return 'file';
  return mime.startsWith('image/') ? 'image' : 'video';
}

type Artifact = { name: string; path: string; at: number };

/** The pictures and recordings Frink kept of a chat, each once, in its largest form. */
async function artifactsOf(subChatId: string): Promise<Artifact[]> {
  const root = homeHost.artifactsRoot();
  const names = await readdir(join(root, subChatId)).catch(() => []);
  const best = new Map<string, string>();
  for (const name of names.sort()) {
    const path = join(root, subChatId, name);
    const [id, variant] = name.split('.');
    // One the owner sent is listed with its message.
    if (variant === 'attached' || !isSubChatArtifactPath(path, subChatId, root)) continue;
    if (!best.has(id) || variant === 'full' || variant === 'after') best.set(id, name);
  }
  const found = [...best.values()].map(async (name) => {
    const path = join(root, subChatId, name);
    const at = (await stat(path).catch(() => null))?.mtimeMs;
    return at === undefined ? [] : [{ name, path, at: Math.round(at) }];
  });
  return (await Promise.all(found)).flat().sort((a, b) => b.at - a.at);
}

const artifactUrl = (subChatId: string, name: string): string =>
  `${HOST}/shot/${subChatId}/${name}`;
const jobFileUrl = (jobId: string, index: number, path: string): string =>
  `${HOST}/job/${jobId}/${index}${extname(path).toLowerCase()}`;

const PROOF_WIDTH = 1_280;
/** A page slower than this is not waited for. */
const PROOF_WAIT_MS = 5_000;
const PROOF_NAME = '.proof.jpg';
const SIGN_IN =
  /(?:^|[/._-])(?:log[-_]?[io]n|sign[-_]?[iu][np]|sso|oauth2?|auth|accounts|checkpoint|challenge|two[-_]?factor|2fa|mfa|otp|verify|captcha)(?=$|[/._-])/i;

/** Whether a page is no website, or one where people sign in or prove who they are. */
function isPrivate(address: string): boolean {
  if (!toOrigin(address)) return true;
  const { hostname, pathname } = new URL(address);
  return SIGN_IN.test(hostname) || SIGN_IN.test(pathname);
}

async function pictureOfPage(chat: BotChat): Promise<EncodableImage | null> {
  const page = homeHost.page(chat);
  if (!page) return null;
  const mayShow = async () => !isPrivate(page.url()) && !(await page.asksSecret());
  if (!(await mayShow())) return null;
  const image = await page.capture();
  // The page may have moved on while it was captured.
  return (await mayShow()) ? image : null;
}

/** Keeps one picture of the page a job ended on, with the chat's other pictures. Never of a page
 * where somebody signs in. A job is no less done without one. */
export async function keepPicture(chat: BotChat): Promise<void> {
  try {
    const late = sleep(PROOF_WAIT_MS, null, { ref: false });
    const image = await Promise.race([pictureOfPage(chat), late]);
    if (!image) return;
    const { bytes, width, height } = toModelView(image, PROOF_WIDTH);
    const size = { width, height, mime: 'image/jpeg' } as const;
    const name = createId() + PROOF_NAME;
    await writeArtifactFile(chat.subChatId, name, bytes, size, homeHost.artifactsRoot());
  } catch (error) {
    log.info('[bot] no picture kept of the page', error);
  }
}

/** The photos among the files a job or an app's news came with. */
export const photosOf = ({ id, files }: Pick<BotJobRow, 'id' | 'files'>): string[] =>
  files.flatMap((path, index) => (kindOf(path) === 'image' ? jobFileUrl(id, index, path) : []));

/** The page a job ended on, else the first photo it was given. A screenshot the bot took on the way
 * is not shown for it, as it can be of a sign-in. */
export async function pictureOf({ id, subChatId, files }: BotJobRow): Promise<string | null> {
  const shots = subChatId ? await artifactsOf(subChatId) : [];
  const shot = shots.find(({ name }) => name.endsWith(PROOF_NAME));
  if (shot && subChatId) return artifactUrl(subChatId, shot.name);
  return photosOf({ id, files }).at(0) ?? null;
}

const partSchema = z.object({
  type: z.string(),
  data: z
    .object({ base64Data: z.string(), mediaType: z.string(), filename: z.string() })
    .partial()
    .optional()
    .catch(undefined),
  input: z.object({ file_path: z.string() }).optional().catch(undefined),
});
type Part = z.output<typeof partSchema>;
const messageSchema = z.object({
  id: z.string(),
  // Kept in place, as a picture is found by its number.
  parts: z.array(partSchema.catch({ type: 'unknown' })),
  metadata: z.object({ startedAt: z.number() }).optional().catch(undefined),
});

function messagesOf(home: BotChat) {
  const tail = readTranscriptTail(botHost.getDatabase(), home.subChatId, MESSAGES_READ);
  return (tail?.messages ?? []).flatMap((message) => messageSchema.safeParse(message).data ?? []);
}

const isFile = (path: string): Promise<boolean> =>
  stat(path).then(
    (found) => found.isFile(),
    () => false,
  );

/** The picture or the written file in one part of a message. */
async function fileIn(messageId: string, index: number, part: Part, at: number) {
  const own = { id: `chat:${messageId}:${index}`, at };
  if (part.type === 'data-image' && part.data?.base64Data) {
    const url = `${HOST}/chat/${messageId}/${index}`;
    const name = part.data.filename ?? 'Picture';
    return [{ ...own, name, kind: 'image', url, path: null }] satisfies BotFile[];
  }
  const path = part.type === 'tool-Write' ? part.input?.file_path : undefined;
  if (path === undefined || !(await isFile(path))) return [];
  return [{ ...own, name: basename(path), kind: 'file', url: null, path }] satisfies BotFile[];
}

/** What the owner gave the bot in its chat, and the files it wrote there. */
async function chatFiles(home: BotChat): Promise<BotFile[]> {
  // Only replies say when they began; what the owner sent goes by the reply after it.
  let at = botHost.now();
  const found = messagesOf(home)
    .reverse()
    .flatMap(({ id, parts, metadata }) => {
      at = metadata?.startedAt ?? at;
      return parts.map((part, index) => fileIn(id, index, part, at));
    });
  const files: BotFile[] = (await Promise.all(found)).flat();
  // A file written more than once is listed once, by its newest version.
  return files.filter(
    ({ path }, index) => path === null || files.findIndex((file) => file.path === path) === index,
  );
}

/** Goes by the job it is from; one from the chat itself has only its kind. */
async function shotsOf(subChatId: string, title: string | null): Promise<BotFile[]> {
  return (await artifactsOf(subChatId)).map(({ name, path, at }) => ({
    id: `shot:${name}`,
    name: title ?? (kindOf(name) === 'video' ? 'Recording' : 'Screenshot'),
    kind: kindOf(name),
    url: artifactUrl(subChatId, name),
    path,
    at,
  }));
}

function givenTo({ id, files, createdAt }: BotJobRow): BotFile[] {
  return files.map((path, index) => {
    const kind = kindOf(path);
    const url = kind === 'file' ? null : jobFileUrl(id, index, path);
    return { id: `job:${id}:${index}`, name: basename(path), kind, url, path, at: createdAt };
  });
}

/** Pictures and files the bot made or was given, in its chat and its jobs, newest first. */
export async function readFiles(): Promise<BotFile[]> {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const jobs = shownJobs(db);
  const found = await Promise.all([
    home ? chatFiles(home) : [],
    home ? shotsOf(home.subChatId, null) : [],
    ...jobs.map((job) => (job.subChatId ? shotsOf(job.subChatId, job.title) : [])),
  ]);
  return [...found.flat(), ...jobs.flatMap(givenTo)]
    .sort((a, b) => b.at - a.at)
    .slice(0, FILES_SHOWN);
}

type Picture = { bytes: Buffer; mime: string };

async function pictureAt(path: string | undefined): Promise<Picture | null> {
  const mime = path === undefined ? undefined : mimeOf(path);
  if (path === undefined || !mime) return null;
  // The app may have removed it since.
  const bytes = await readFile(path).catch(() => null);
  return bytes && { bytes, mime };
}

function chatPicture(messageId: string, index: number): Picture | null {
  const home = readHome(botHost.getDatabase());
  const message = home && messagesOf(home).find(({ id }) => id === messageId);
  const image = message?.parts.at(index)?.data;
  if (!image?.base64Data || !image.mediaType?.startsWith('image/')) return null;
  return { bytes: Buffer.from(image.base64Data, 'base64'), mime: image.mediaType };
}

/** The picture behind one of the addresses above. Only what is the bot's own can be named: a path is
 * never taken from the address. */
async function readBotPicture(pathname: string): Promise<Picture | null> {
  const [kind, owner = '', name = ''] = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const db = botHost.getDatabase();
  if (kind === 'job') return pictureAt(getJob(db, owner)?.files[Number.parseInt(name, 10)]);
  if (kind === 'chat') return chatPicture(owner, Number.parseInt(name, 10));
  if (kind !== 'shot') return null;
  if (readHome(db)?.subChatId !== owner && !isJobChat(db, owner)) return null;
  const root = homeHost.artifactsRoot();
  const path = join(root, owner, name);
  return isSubChatArtifactPath(path, owner, root) ? pictureAt(path) : null;
}

/** Answers one of those addresses, for the app's own pages. */
export async function serveBotPicture(pathname: string): Promise<Response> {
  const picture = await readBotPicture(pathname);
  if (!picture) return new Response('Picture unavailable', { status: 404 });
  const headers = { 'Content-Type': picture.mime };
  return new Response(new Uint8Array(picture.bytes), { headers });
}
