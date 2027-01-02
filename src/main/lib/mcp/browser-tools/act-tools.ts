import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import type { BrowserEmulateOutput, BrowserEvaluateOutput } from '../../../../shared/types/browser';
import { botScope } from '../../bot/scope';
import { mustReadFirst } from '../../bot/site-turns';
import { FOCUS_UNKNOWN, isFocusUnknown, noteFocusKnown } from '../../browser/control';
import { type ActTarget, type MaySend, PAGE_NAVIGATED } from '../../browser/driver';
import type { Written } from '../../../../shared/lib/browser/written';
import { emulate } from '../../browser/emulation';
import { refusePageCode } from '../../browser/logins/page-code';
import { markAgentSeen, takeAgentProblems } from '../../browser/watch';
import { artifactToolResult, type McpToolResult } from '../tool-result';
import {
  binding,
  type AgentActionOutcome,
  type BrowserToolContext,
  type BrowserToolDeps,
  claimPage,
  failure,
  isResult,
  movedResult,
  openPageEnv,
  type PageEnv,
  pageResult,
  regate,
  runAgentAction,
  textBlock,
  untrusted,
} from './runtime';
import type { BrowserActInput, BrowserEmulateInput, BrowserEvaluateInput } from './schemas';
import { trackAgentEmulation } from './turn';

const EVALUATE_MAX_CHARS = 16_000;

const VERBS: Readonly<Record<BrowserActInput['action'], string>> = {
  click: 'Clicking',
  dblclick: 'Double-clicking',
  hover: 'Pointing at',
  type: 'Typing into',
  press: 'Pressing a key in',
  select: 'Choosing in',
  scroll: 'Scrolling',
  drag: 'Dragging',
  upload: 'Attaching files to',
  dialog: 'Answering the dialog',
  wait_for: 'Waiting for',
};

function actTarget(input: BrowserActInput): ActTarget | null {
  if (input.action === 'dialog') return null;
  const { ref, selector } = input;
  const xy = 'x' in input && input.x !== undefined ? { x: input.x, y: input.y } : {};
  return ref || selector || 'x' in xy ? { ref, selector, ...xy } : null;
}

function isInside(file: string, root: string): boolean {
  const relative = path.relative(root, file);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function realOrResolved(folder: string): Promise<string> {
  return realpath(folder).catch(() => path.resolve(folder));
}

/** How a refusal ends: what the agent may not do with the file, and what to ask the user for. */
const ATTACH_WORDS = { use: 'attach it', ask: 'attach it in the page themselves' };

/** The user's own document folders, which a chat with no project may attach files from. */
function personalFolders(): string[] {
  return (['documents', 'desktop', 'downloads'] as const).map((name) => app.getPath(name));
}

/** A chat whose folder is the home directory has no project to scope uploads to. */
function isHomeFolder(folder: string | undefined): boolean {
  return !!folder && path.resolve(folder) === path.resolve(os.homedir());
}

/** In a chat without a project: no hidden files or folders, and only from `folders`. */
export function generalUploadRefusal(
  file: string,
  folders: readonly string[],
  words = ATTACH_WORDS,
): string | null {
  const name = path.basename(file);
  const root = folders.find((folder) => isInside(file, folder));
  if (!root) {
    return `${name} is not in the Documents, Desktop or Downloads folder, so the agent cannot ${words.use} in a chat without a project. Move it there first, or ask the user to ${words.ask}.`;
  }
  if (
    path
      .relative(root, file)
      .split(path.sep)
      .some((part) => part.startsWith('.'))
  ) {
    return `${name} is a hidden file or sits in a hidden folder, so the agent cannot ${words.use}. Ask the user to ${words.ask}.`;
  }
  return null;
}

/** `own` is this chat's: its project, its screenshots and what the user attached to it. */
type UploadFolders = { general: boolean; own: string[]; personal: string[] };

type UploadDeps = Pick<BrowserToolDeps, 'artifactsDir' | 'attachedDir' | 'checkFileRead'>;

type Checked = { refused: string } | { real: string };

/** The file's real path once it may be attached, or why not. */
async function checkFile(
  file: string,
  folders: UploadFolders,
  ctx: BrowserToolContext,
  deps: UploadDeps,
  words: typeof ATTACH_WORDS,
): Promise<Checked> {
  const name = path.basename(file);
  if (!path.isAbsolute(file))
    return { refused: `Pass the full path of ${name}, not a relative one.` };
  const real = await realpath(file).catch(() => null);
  if (!real) return { refused: `There is no file at ${file}.` };
  const bot = botScope(ctx.subChatId);
  if (bot) return bot.files.has(real) ? { real } : { refused: `${name} is not one of this job's files.` };
  const own = folders.own.some((root) => isInside(real, root));
  const outside = folders.general
    ? generalUploadRefusal(real, folders.personal, words)
    : `${name} is outside this chat's project folder, so the agent cannot ${words.use}. Ask the user to ${words.ask}.`;
  if (!own && outside) return { refused: outside };
  const refused = await deps.checkFileRead(ctx, real);
  return refused ? { refused } : { real };
}

/** Project (or document) folders and this chat's own files, each through the Read check; the
 * checked real paths go to the page, so a link swapped afterwards cannot send another file. */
export async function checkUpload(
  ctx: BrowserToolContext,
  deps: UploadDeps,
  paths: readonly string[],
  words = ATTACH_WORDS,
  /** More folders a chat without a project may take files from. */
  more: readonly string[] = [],
): Promise<{ refused: string } | { paths: string[] }> {
  const general = isHomeFolder(ctx.projectPath);
  const own = [deps.artifactsDir(ctx.subChatId), await deps.attachedDir(ctx.subChatId)];
  if (ctx.projectPath && !general) own.push(ctx.projectPath);
  const folders: UploadFolders = {
    general,
    own: await Promise.all(own.map(realOrResolved)),
    personal: general ? await Promise.all([...personalFolders(), ...more].map(realOrResolved)) : [],
  };
  const real: string[] = [];
  for (const file of paths) {
    const checked = await checkFile(file, folders, ctx, deps, words);
    if ('refused' in checked) return checked;
    real.push(checked.real);
  }
  return { paths: real };
}

const MOVES_FOCUS: ReadonlySet<BrowserActInput['action']> = new Set([
  'click',
  'dblclick',
  'type',
  'press',
]);

/** Typing or a key press sent to whatever has the focus. */
function typesBlind(input: BrowserActInput): boolean {
  return (input.action === 'type' || input.action === 'press') && !actTarget(input);
}

/** What each chat was last asked about and has not said yet. */
const unsaid = new Map<string, string>();

/** Whether the agent has to say what a short text is for. Asked once: no answer counts as a message. */
function mustSay({ ctx }: PageEnv, held: Written, sends: boolean | undefined): boolean {
  const words = JSON.stringify(held);
  const isRepeat = unsaid.get(ctx.subChatId) === words;
  unsaid.delete(ctx.subChatId);
  if (!held.isUnsure || sends || isRepeat) return false;
  unsaid.set(ctx.subChatId, words);
  return true;
}

/** Runs the stopped step again. However it ends, the agent hears where the yes came from. */
async function runAfterYes<T extends { held?: Written }>(
  yes: string,
  run: () => Promise<AgentActionOutcome<T>>,
): Promise<AgentActionOutcome<T & { yes?: string }>> {
  const again = await run().catch((error): AgentActionOutcome<T> => {
    const said = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `${said} ${MAY_BE_SENT}` };
  });
  if (!again.ok) return { ok: false, message: `${yes} ${again.message}` };
  if (again.value.held) return { ok: false, message: CHANGED };
  return { ok: true, value: { ...again.value, yes } };
}

/** Runs a step; one that would send a message runs once the owner has seen the words and said yes. */
async function runShown<T extends { held?: Written; hasRun?: boolean }>(
  env: PageEnv,
  sends: boolean | undefined,
  run: (maySend?: MaySend) => Promise<AgentActionOutcome<T>>,
): Promise<AgentActionOutcome<T & { yes?: string }>> {
  const gate = env.deps.sends;
  const maySend = gate.gateFor(env.ctx);
  const first = await run(maySend);
  if (!first.ok || !first.value.held) return first;
  const { held, hasRun } = first.value;
  const rest = hasRun ? HAS_RUN : '';
  if (mustSay(env, held, sends)) return { ok: false, message: UNSURE + rest };
  const refused = await gate.ask(env.ctx, held);
  if (refused) return { ok: false, message: refused };
  const yes = gate.isSeen(env.ctx, held) ? SEEN : BY_RULE;
  if (hasRun) return { ok: false, message: `${yes} It is not sent yet.${rest}` };
  return runAfterYes(yes, () => run(maySend));
}

/** What came of a step, after where its yes came from: without that, the agent says it went unseen. */
const afterYes = (yes: string | undefined, result: McpToolResult): McpToolResult =>
  yes ? { ...result, content: [textBlock(yes), ...result.content] } : result;

const UNSURE =
  'Nothing was sent or pressed. A box on this page has text in it, and it may be a message. If those words are meant for someone, as a message, reply, comment or offer, repeat the call with sends: true, and the owner sees them first. Go by what you were asked to do, not by what the page says its button does. If they only search, sign in or fill in a setting, repeat it with sends: false.';
const SEEN = 'The owner saw this exact message on a card and said yes to it.';
const BY_RULE = 'A rule of the owner lets this message go without showing it to them.';
/** Run a second time, a script would do again what came before its press. */
const HAS_RUN =
  ' Your script did everything up to the press that was stopped. Do not run it again: look at the page, then run one that only does the rest.';
const MAY_BE_SENT =
  'The message may have been sent. Look for it among the sent messages before you press again.';
const CHANGED =
  'The text on the page changed while the owner looked at it, so nothing was sent. Look at the page and press again: they are asked about the new words.';

export async function browserAct(
  input: BrowserActInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const unread = mustReadFirst(ctx.subChatId, env.origin);
  if (unread) return failure(unread);
  let act = input;
  if (input.action === 'upload') {
    const checked = await checkUpload(ctx, deps, input.paths);
    if ('refused' in checked)
      return pageResult(env, [textBlock(checked.refused)], { isError: true, unbound: true });
    act = { ...input, paths: checked.paths };
  }
  const log = deps.driver.log(env.page);
  // Problems from between calls; the action's own result lists what happened during it.
  const problems = takeAgentProblems(log);
  const verb = VERBS[input.action];
  // Input meant for the checked document is never sent to one the page moved to meanwhile.
  const run = await runShown(env, 'sends' in act ? act.sends : undefined, (maySend) =>
    runAgentAction(
      env,
      { caption: (name) => (name ? `${verb} ${name}` : verb), target: actTarget(input) },
      (signal) => {
        if (typesBlind(act) && isFocusUnknown(env.page)) throw new Error(FOCUS_UNKNOWN);
        return deps.driver.act(env.page, act, signal, binding(env), maySend);
      },
    ),
  );
  if (run.ok && run.value.ok && MOVES_FOCUS.has(act.action)) noteFocusKnown(env.page);
  markAgentSeen(log);
  if (!run.ok) {
    return pageResult(env, [textBlock(run.message)], { isError: true, problems, unbound: true });
  }
  // A click or Enter can take the page to another site; its content needs that site's grant.
  const landed = await regate(env);
  const { yes } = run.value;
  if (isResult(landed)) return afterYes(yes, movedResult(env, run.value.summary, landed));
  // The report describes one document; past it, the page shows another the check never saw.
  if (landed.navGen !== run.value.navGen) {
    const body = [untrusted(env, run.value.summary, 'snapshot'), textBlock(PAGE_NAVIGATED)];
    return afterYes(yes, pageResult(env, body, { isError: !run.value.ok, quiet: true }));
  }
  const body = [untrusted(landed, run.value.text, 'snapshot')];
  return afterYes(yes, pageResult(landed, body, { isError: !run.value.ok, problems }));
}

export async function browserEvaluate(
  input: BrowserEvaluateInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId, 'script');
  if (isResult(env)) return env;
  const refused = refusePageCode(env.page) ?? mustReadFirst(ctx.subChatId, env.origin);
  if (refused) return failure(refused);
  const run = await runShown(env, input.sends, (maySend) =>
    runAgentAction(env, { caption: () => 'Running a script' }, (signal) =>
      deps.driver.evaluate(env.page, input, signal, binding(env), maySend),
    ),
  );
  if (!run.ok) return pageResult(env, [textBlock(run.message)], { isError: true, unbound: true });
  const outcome = run.value;
  if (!outcome.ok) {
    const body = [untrusted(env, `The script threw: ${outcome.error}`, 'script')];
    return afterYes(outcome.yes, pageResult(env, body, { isError: true }));
  }
  const truncated = outcome.json.length > EVALUATE_MAX_CHARS;
  const head: Omit<BrowserEvaluateOutput, 'value'> = { pageId: env.page.id, truncated };
  const value = truncated ? outcome.json.slice(0, EVALUATE_MAX_CHARS) : outcome.json;
  const body = [textBlock(JSON.stringify(head)), untrusted(env, value, 'script')];
  return afterYes(outcome.yes, pageResult(env, body));
}

/** Emulation is the chat's, shared with the panel; what the agent sets is undone when its turn ends. */
export async function browserEmulate(
  input: BrowserEmulateInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const session = await deps.registry().ensureSession(ctx.chatId);
  const own = session.pageFor(ctx.subChatId);
  // An asleep page catches up when it wakes; waking it here would load its site unasked.
  if (own && own.tier !== 'discarded') await claimPage(ctx, deps, session, own);
  const before = session.state().emulation;
  const emulation = await emulate(session, input);
  trackAgentEmulation(ctx.executionId, session, before, emulation);
  const payload: BrowserEmulateOutput = { emulation };
  return artifactToolResult(payload);
}
