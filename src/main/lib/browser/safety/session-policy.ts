import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { app, type DownloadItem, type Session, type WebContents } from 'electron';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import { isLoopbackOrigin } from '../../permissions/v2/browser-grant';
import {
  type AskUser,
  askOnce,
  askUserNatively,
  promptLine,
  type RememberedAnswers,
} from './native-prompt';
import { isUnseen } from './unseen';

type Permission = Parameters<NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>>[1];

type PolicySession = Pick<
  Session,
  | 'setDevicePermissionHandler'
  | 'setDisplayMediaRequestHandler'
  | 'setPermissionCheckHandler'
  | 'setPermissionRequestHandler'
> & {
  on(
    event: 'will-download',
    listener: (event: Electron.Event, item: DownloadItem, webContents: WebContents | null) => void,
  ): void;
};

export type BrowserDownload = {
  webContentsId: number;
  url: string;
  filename: string;
  path: string;
  state: 'completed' | 'cancelled' | 'interrupted';
};

export type BrowserSessionPolicyOptions = {
  /** Called as a download starts, while its page still exists; the returned function hears how
   * it ended, which can be after the page closed. */
  onDownload?: (webContentsId: number) => ((download: BrowserDownload) => void) | null;
};

export type SessionPolicyDeps = {
  ask: AskUser;
  userDataDir: () => string;
  exists: (file: string) => boolean;
  makeDir: (dir: string) => void;
};

const defaultDeps: SessionPolicyDeps = {
  ask: askUserNatively,
  userDataDir: () => app.getPath('userData'),
  exists: existsSync,
  makeDir: (dir) => mkdirSync(dir, { recursive: true }),
};

const ALWAYS_ALLOWED: ReadonlySet<Permission> = new Set([
  'clipboard-sanitized-write',
  'fullscreen',
  'pointerLock',
]);
const LOOPBACK_ONLY: ReadonlySet<Permission> = new Set([
  'local-network-access',
  'loopback-network',
  'local-network',
]);
const ASK_COPY: Partial<Record<Permission, string>> = {
  media: 'wants to use your camera or microphone',
  geolocation: 'wants to know your location',
  'geolocation-approximate': 'wants to know your rough location',
  'clipboard-read': 'wants to see what you copied',
};

const policySessions = new WeakSet<PolicySession>();
/** Where downloads still running will be saved: nothing is on disk there until they finish. */
const pendingPaths = new Set<string>();

function originOf(url: string | undefined): string | null {
  return url ? toOrigin(url) : null;
}

function answerKey(permission: Permission, origin: string): string {
  return `${permission}|${origin}`;
}

/** Synchronous answer for a permission, or 'ask' when the person has to decide. */
function quickAnswer(
  permission: Permission,
  origin: string | null,
  answers: RememberedAnswers,
): boolean | 'ask' {
  if (ALWAYS_ALLOWED.has(permission)) return true;
  if (LOOPBACK_ONLY.has(permission)) return origin !== null && isLoopbackOrigin(origin);
  if (!ASK_COPY[permission] || origin === null) return false;
  const known = answers.get(answerKey(permission, origin));
  return known === true || known === false ? known : 'ask';
}

function askForPermission(
  permission: Permission,
  origin: string,
  answers: RememberedAnswers,
  ask: AskUser,
): Promise<boolean> {
  const host = promptLine(new URL(origin).host);
  return askOnce(answers, answerKey(permission, origin), () =>
    ask({
      type: 'question',
      buttons: ['Allow', 'Block'],
      defaultId: 1,
      cancelId: 1,
      message: `${host} ${ASK_COPY[permission]}`,
      detail: 'This is a page in Frink’s browser. Frink remembers your answer until it restarts.',
    }),
  );
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A file name that cannot leave its folder or trip Windows' reserved names. */
export function safeDownloadName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 180);
  if (!cleaned) return 'download';
  return WINDOWS_RESERVED.test(cleaned) ? `_${cleaned}` : cleaned;
}

function uniquePath(dir: string, name: string, exists: (file: string) => boolean): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let n = 1; exists(candidate) && n < 1000; n += 1) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
  }
  return candidate;
}

function handleDownload(
  item: DownloadItem,
  webContents: WebContents,
  options: BrowserSessionPolicyOptions,
  deps: SessionPolicyDeps,
): void {
  const dir = path.join(deps.userDataDir(), 'browser-downloads');
  deps.makeDir(dir);
  const taken = (file: string) => pendingPaths.has(file) || deps.exists(file);
  const savePath = uniquePath(dir, safeDownloadName(item.getFilename()), taken);
  pendingPaths.add(savePath);
  item.setSavePath(savePath);
  const webContentsId = webContents.id;
  const report = options.onDownload?.(webContentsId);
  item.once('done', (_event, state) => {
    pendingPaths.delete(savePath);
    report?.({
      webContentsId,
      url: item.getURL(),
      filename: path.basename(savePath),
      path: savePath,
      state,
    });
  });
}

/** Deny-by-default permissions and a downloads folder for a browser session; applied once. */
export function installBrowserSessionPolicy(
  session: PolicySession,
  options: BrowserSessionPolicyOptions,
  deps: SessionPolicyDeps = defaultDeps,
): void {
  if (policySessions.has(session)) return;
  policySessions.add(session);
  const answers: RememberedAnswers = new Map();

  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (isUnseen(webContents)) return callback(false);
    const origin = originOf(details.requestingUrl);
    const quick = quickAnswer(permission, origin, answers);
    if (quick !== 'ask' || origin === null) {
      callback(quick === true);
      return;
    }
    void askForPermission(permission, origin, answers, deps.ask).then(callback);
  });
  session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) =>
      !isUnseen(webContents) &&
      quickAnswer(permission, originOf(requestingOrigin), answers) === true,
  );
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  session.on('will-download', (event, item, webContents) => {
    // Null once its page has closed, as the page of a read that failed has by then.
    if (!webContents || isUnseen(webContents)) event.preventDefault();
    else handleDownload(item, webContents, options, deps);
  });
}
