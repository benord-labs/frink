// bun run eval:bot [--base <git ref>] [--runs <n>] [--case <glob>] [--reason <why no case>]
// bun run eval:bot --base <git ref> --untried <why>
// bun run eval:bot --base <git ref> --check
// Tries every case on a real model with what this checkout tells the bot, and with what it was told
// where this branch left `base`. A run of all cases notes in receipt.json what was tried. --untried notes
// it without a run, for what can't change anything, such as a typo. --check only reads, and is free.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ANSWERS, type Case, CASES, type Grader, MAIL_TOOLS } from './cases';
import {
  changedPieces,
  missingProof,
  type Pieces,
  type Proof,
  proofOf,
  readPieces,
  type Receipt,
  withProof,
} from './receipt';
import { readAbove, readChat, readJob } from './told';
import { countTries, type EvalResult, IS_BAD, type Verdict, verdictOn } from './verdict';

const ROOT = resolve(import.meta.dirname, '../../..');
// Outside the repository: Claude Code refuses a plugin in one with many worktrees.
const OUT = mkdtempSync(join(tmpdir(), 'bot-evals-'));
const CLAUDE = join(ROOT, `resources/bin/${process.platform}-${process.arch}/claude`);
const MODEL = 'claude-sonnet-5-6';
const RECEIPT = join(import.meta.dirname, 'receipt.json');
// The bot has none of these, but for ToolSearch in its own chat: without it every tool's description is
// in view from the start, as the app has it there.
const NOT_THE_BOTS = ['Agent', 'Skill', 'Glob', 'Grep', 'ToolSearch'];

// What vitest.setup.ts does for tests: no Electron is downloaded, and crash reporting, which needs a
// running one, stays out.
process.env.ELECTRON_OVERRIDE_DIST_PATH = join(ROOT, 'node_modules/.electron-eval-sentinel');
registerHooks({
  resolve: (name, context, next) =>
    next(name.endsWith('/sentry/init') ? 'node:constants' : name, context),
});

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    runs: { type: 'string', default: '5' },
    case: { type: 'string', default: '*' },
    reason: { type: 'string' },
    untried: { type: 'string' },
    check: { type: 'boolean' },
  },
});
const tries = Number(values.runs);

type Frontmatter = { [key: string]: string | number | boolean | undefined };

/** JSON is valid YAML, so every value in the frontmatter is written as JSON. */
const markdown = (head: Frontmatter, body = '') =>
  `---\n${Object.entries(head)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join('\n')}\n---\n\n${body}\n`;

const inFull = (grader: Grader) =>
  grader.type === 'tool_used'
    ? { ...grader, tool: `mcp__plugin_frink_frink__${grader.tool}` }
    : grader;

async function writePlugin(folder: string, root: string): Promise<void> {
  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), content);
  };
  const chat = await readChat(root, folder);
  const job = await readJob(root);
  const withAbove = await readAbove(root);
  const usual = Object.entries(ANSWERS);
  write('.claude-plugin/plugin.json', JSON.stringify({ name: 'frink', version: '0.0.0' }));
  write('.mcp.json', JSON.stringify({ mcpServers: { frink: { command: 'false' } } }));
  for (const [name, each] of Object.entries<Case>(CASES)) {
    const { prompt, tools } =
      'job' in each ? job : { ...chat, tools: [...chat.tools, ...MAIL_TOOLS] };
    const head = { max_turns: 15, timeout_seconds: 120, append_system_prompt: prompt };
    const message = (): string => {
      if ('job' in each) return job.message(each.job);
      return each.above ? withAbove(each.above, each.ask) : each.ask;
    };
    write(`evals/${name}/prompt.md`, markdown(head, message()));
    write(`evals/${name}/mocks/frink/_tools.json`, JSON.stringify({ tools }));
    const answers = new Map([...usual, ...Object.entries(each.answers ?? {})]);
    for (const { name: tool } of tools) {
      const answer = answers.get(tool);
      const type = { type: 'fixed', error: answer === undefined };
      write(`evals/${name}/mocks/frink/${tool}.md`, markdown(type, answer ?? 'That did not work.'));
    }
    for (const [title, grader] of Object.entries(each.graders)) {
      const { criteria, ...rest } = { criteria: undefined, ...inFull(grader) };
      write(`evals/${name}/graders/${title}.md`, markdown(rest, criteria));
    }
  }
}

/** Writes the cases with what the source in `root` tells the bot, and returns their folder. */
async function prepare(side: string, root: string): Promise<string> {
  const folder = join(OUT, side);
  mkdirSync(folder, { recursive: true });
  await writePlugin(folder, root);
  return folder;
}

async function runCases(folder: string): Promise<EvalResult> {
  const result = `${folder}.json`;
  const args = ['plugin', 'eval', folder, '--trust-plugin', '--ablation', 'none', '--no-publish'];
  args.push('--model', MODEL, '--judge-model', MODEL, '--concurrency', '4', '--json', result);
  args.push('--runs', String(tries), '--case', values.case, '--disallow-tools', ...NOT_THE_BOTS);
  // It also exits with 1 when a case misses a try, so the result file is what counts.
  await new Promise((done, fail) =>
    spawn(CLAUDE, args, { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('error', fail)
      .on('close', done),
  );
  return JSON.parse(readFileSync(result, 'utf8'));
}

/** Reads the source where this branch left `ref`. It is put inside the repository, so that what it
 * imports is found in node_modules. */
async function withBase<T>(ref: string, read: (source: string) => Promise<T>): Promise<T> {
  // Not `ref` itself: what was merged there since is no part of this branch.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const left = git('merge-base', 'HEAD', ref).trim();
  console.log(`Base: ${git('log', '-1', '--format=%h %s', left).trim()}`);
  const cache = join(ROOT, '.cache');
  mkdirSync(cache, { recursive: true });
  const source = mkdtempSync(join(cache, 'bot-evals-base-'));
  try {
    const archive = join(OUT, 'base.tar');
    git('archive', '-o', archive, left);
    execFileSync('tar', ['-xf', archive, '-C', source]);
    return await read(source);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
}

const readReceipt = (): Receipt => JSON.parse(readFileSync(RECEIPT, 'utf8'));

function note(pieces: string[], now: Pieces, proof: Proof): void {
  const receipt = withProof(readReceipt(), pieces, now, proof);
  writeFileSync(RECEIPT, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`\nNoted in receipt.json, to commit: ${pieces.join(', ')}`);
}

function check(now: Pieces, base: Pieces): void {
  const missing = missingProof(now, base, readReceipt());
  if (missing.length === 0)
    return console.log('What the bot is told was tried, or did not change.');
  console.error(`Changed, but not tried on a real model as it is now: ${missing.join(', ')}
Run \`bun run eval:bot --base origin/main\` and commit receipt.json. CONTRIBUTING.md says how, under
"What the bot is told". It needs a Claude login: without one, ask a maintainer to run it.`);
  process.exitCode = 1;
}

/** Tries the cases on each side, and says how each came out. */
async function tryCases(folders: string[]): Promise<Map<string, Verdict>> {
  const [now, base] = await Promise.all(folders.map(runCases));
  if (now.cases.length === 0) throw new Error(`No case is called ${values.case}.`);
  const inBase = new Map(base?.cases.map(({ name, arms }) => [name, countTries(arms.with)]));
  const verdicts = new Map<string, Verdict>();
  for (const { name, arms } of now.cases) {
    const before = inBase.get(name);
    const counted = countTries(arms.with);
    const verdict = verdictOn(tries, counted, before);
    verdicts.set(name, verdict);
    const was = before ? `${before.passed}/${before.measured} -> ` : '';
    console.log(`${name.padEnd(26)} ${was}${counted.passed}/${counted.measured}  ${verdict}`);
    const error = arms.with.find((run) => run.error)?.error;
    if (error) console.log(`  ${error}`);
    if (IS_BAD.has(verdict)) process.exitCode = 1;
  }
  return verdicts;
}

if (values.untried?.trim() === '')
  throw new Error('Say why it need not be tried: --untried "a typo"');
const isFree = values.check || values.untried !== undefined;
// Both are ready before either starts: a base that can't be read costs nothing.
const folders = isFree ? [] : [await prepare('now', ROOT)];
if (!values.base) {
  if (isFree) throw new Error('Say what to compare with: --base origin/main');
  await tryCases(folders);
} else {
  const now = await readPieces(ROOT, OUT);
  const base = await withBase(values.base, async (source) => {
    if (!isFree) folders.push(await prepare('base', source));
    return readPieces(source, OUT);
  });
  const changed = changedPieces(now, base);
  if (values.check) check(now, base);
  else if (values.untried) note(changed, now, { untried: values.untried });
  else {
    const proof = proofOf(await tryCases(folders), values.reason);
    const isWhole = values.case === '*' && changed.length > 0;
    if (isWhole && 'refused' in proof)
      console.log(`\nNothing noted in receipt.json: ${proof.refused}.`);
    else if (isWhole && !('refused' in proof)) note(changed, now, proof);
  }
}
