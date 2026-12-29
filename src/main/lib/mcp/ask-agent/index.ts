import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { nativeImage } from 'electron';
import log from 'electron-log';
import { z } from 'zod';
import type { ChatArtifact } from '../../../../shared/types/chat-artifacts';
import { publishChatArtifact } from '../../chat-artifacts';
import { toModelView } from '../../chat-artifacts/encode';
import { subChatArtifactsDir, writeArtifactFile } from '../../chat-artifacts/store';
import { createId } from '../../db/utils';
import { pastedDirFor } from '../../claude/pasted-files';
import { checkUpload } from '../browser-tools/act-tools';
import { type BrowserToolContext, CARD_NOT_SHOWN, checkFileRead } from '../browser-tools/runtime';
import { artifactToolResult, type McpToolResult, toolResult } from '../tool-result';
import { type HelperAnswer, runCodexHelper } from './codex-helper';
import { ASK_AGENT, askAgentSchema } from './definition';
import { readHelperFiles } from './files';

export { ASK_AGENT, ASK_AGENT_HINT, hasHelper } from './definition';

const MAX_AT_ONCE = 3;
// Together under Claude's own limit on a Frink tool call (resolve-frink-servers.ts), so no helper
// outlives the call that asked for it.
const FILES_MINUTES = 4;
const LIMIT_MINUTES = 5;

const SEND_WORDS = {
  use: 'send it to a helper',
  ask: 'put a copy in the project folder, or in Documents, Desktop or Downloads if this chat has no project',
};

/** Each provider a helper can run on: its name for the user, and how to run one job on it. */
const HELPERS = { codex: { name: 'Codex', run: runCodexHelper } } as const;

const running = new Map<string, number>();

const DEFAULT_DEPS = {
  filesMs: FILES_MINUTES * 60_000,
  limitMs: LIMIT_MINUTES * 60_000,
  artifactsDir: (subChatId: string) => subChatArtifactsDir(subChatId),
  attachedDir: (subChatId: string) => pastedDirFor(subChatId),
  checkFileRead: (ctx: BrowserToolContext, file: string) =>
    checkFileRead(ctx, file, 'Send this file to a helper'),
  publish: publishChatArtifact,
};
export type AskAgentDeps = typeof DEFAULT_DEPS;

/** Copies a picture into the chat's own folder, where browser_act may upload it from. */
async function keepPicture(subChatId: string, source: string, madeBy: string) {
  const bytes = await readFile(source);
  const image = nativeImage.createFromBuffer(bytes);
  const { width, height } = image.getSize();
  if (!width || !height) throw new Error('The picture could not be opened.');
  const id = createId();
  const meta = { width, height, mime: 'image/png' as const };
  const view = await writeArtifactFile(subChatId, `${id}.picture.png`, bytes, meta);
  const artifact: ChatArtifact = {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'picture',
    madeBy,
    view,
  };
  return { artifact, path: view.path, model: toModelView(image, width) };
}

async function answerResult(
  ctx: BrowserToolContext,
  deps: AskAgentDeps,
  name: string,
  answer: HelperAnswer,
): Promise<McpToolResult> {
  const { text, problem } = answer;
  if (answer.pictures.length === 0) {
    if (problem) return toolResult([problem, text].filter(Boolean).join('\n\n'), true);
    if (!text) return toolResult(`${name} ended without an answer or a picture.`, true);
    return artifactToolResult({ answer: text, pictures: [], note: `${name} made no picture.` });
  }
  const kept = await Promise.all(
    answer.pictures.map((source) => keepPicture(ctx.subChatId, source, name)),
  );
  const shown = kept.map(({ artifact }) => deps.publish(ctx.executionId, ctx.subChatId, artifact));
  const note = [problem, shown.includes(false) && CARD_NOT_SHOWN].filter(Boolean).join(' ');
  return artifactToolResult(
    { answer: text, pictures: kept.map(({ path }) => path), ...(note && { note }) },
    kept.map(({ model }) => ({ bytes: model.bytes, mimeType: 'image/jpeg' as const })),
  );
}

function withStop(ctx: BrowserToolContext, limit: AbortSignal): AbortSignal {
  return ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, limit]) : limit;
}

async function runHelper(
  input: z.output<typeof askAgentSchema>,
  ctx: BrowserToolContext,
  deps: AskAgentDeps,
): Promise<McpToolResult> {
  const helper = HELPERS[input.agent];
  const wait = AbortSignal.timeout(deps.filesMs);
  const asking = { ...ctx, abortSignal: withStop(ctx, wait) };
  const checked = await checkUpload(asking, deps, input.files ?? [], SEND_WORDS);
  if (wait.aborted) {
    const late = `The files were not allowed within ${FILES_MINUTES} minutes, so ${helper.name} was not asked.`;
    return toolResult(`${late} Tell the user, and try again once they are back.`, true);
  }
  if ('refused' in checked) return toolResult(checked.refused, true);
  const limit = AbortSignal.timeout(deps.limitMs);
  const copies = await mkdtemp(path.join(os.tmpdir(), 'frink-helper-files-'));
  let answer: HelperAnswer;
  try {
    const signal = withStop(ctx, limit);
    const files = await readHelperFiles(checked.paths, copies, signal);
    if ('refused' in files) return toolResult(files.refused, true);
    answer = await helper.run({ ...files, task: input.task, signal });
  } finally {
    await rm(copies, { recursive: true, force: true });
  }
  if (ctx.abortSignal?.aborted) return toolResult(`${helper.name} was stopped.`, true);
  const late = `${helper.name} did not finish in ${LIMIT_MINUTES} minutes, so it was stopped.`;
  return answerResult(
    ctx,
    deps,
    helper.name,
    limit.aborted ? { ...answer, problem: late } : answer,
  );
}

function refusal(
  agent: z.output<typeof askAgentSchema>['agent'],
  ctx: BrowserToolContext,
): string | null {
  const { name } = HELPERS[agent];
  if (ctx.mode === 'plan') {
    return 'Helpers cannot be asked in Plan mode. Put the job in your plan and do it once the plan is approved.';
  }
  if (agent === ctx.runtime) return `This chat already runs on ${name}, so do the job yourself.`;
  if ((running.get(ctx.subChatId) ?? 0) >= MAX_AT_ONCE) {
    return `${MAX_AT_ONCE} helpers are already working for this chat. Wait for one to finish.`;
  }
  return null;
}

/** Runs `ask_agent`: one job on another provider, answered with its words and picture paths. */
export async function askAgent(
  args: Record<string, unknown>,
  ctx: BrowserToolContext | null,
  deps: AskAgentDeps = DEFAULT_DEPS,
): Promise<McpToolResult> {
  const parsed = askAgentSchema.safeParse(args);
  if (!parsed.success)
    return toolResult(`Invalid arguments: ${z.prettifyError(parsed.error)}`, true);
  if (!ctx) return toolResult(`${ASK_AGENT} needs a live chat turn.`, true);
  const refused = refusal(parsed.data.agent, ctx);
  if (refused) return toolResult(refused, true);
  running.set(ctx.subChatId, (running.get(ctx.subChatId) ?? 0) + 1);
  try {
    return await runHelper(parsed.data, ctx, deps);
  } catch (error) {
    log.warn('[ask_agent] helper failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    return toolResult(`The helper could not finish that: ${message}`, true);
  } finally {
    const left = (running.get(ctx.subChatId) ?? 1) - 1;
    if (left > 0) running.set(ctx.subChatId, left);
    else running.delete(ctx.subChatId);
  }
}
