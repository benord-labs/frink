// bun run eval:bot [--base <git ref>] [--runs <n>] [--case <glob>] [--reason <why no case>]
// bun run eval:bot --base <git ref> --untried <why> [--only <piece>]...
// bun run eval:bot --base <git ref> --check
// Tries every case on a real model with what this checkout tells the bot, and with what it was told
// where this branch left `base`. A run of all cases notes in receipt.json what was tried. --untried notes
// it without a run, for what can't change anything, such as a typo, or can't be tried here. --check only
// reads, and is free.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ANSWERS, type Case, CASES, type Grader, MAIL_TOOLS } from './cases';
import { type Answer, readRealAnswer } from './real-answer';
import {
  changedPieces,
  casesWith,
  changeIn,
  hashIn,
  type Heard,
  missingProof,
  type Pieces,
  piecesNamed,
  type Proof,
  proveEach,
  readPieces,
  type Receipt,
  withProof,
} from './receipt';
import { readChat, readJob } from './told';
import { countTries, type EvalResult, IS_BAD, type Verdict, verdictOn, wasCalled } from './verdict';

const ROOT = resolve(import.meta.dirname, '../../..');
// Outside the repository: Claude Code refuses a plugin in one with many worktrees.
const OUT = mkdtempSync(join(tmpdir(), 'bot-evals-'));
const CLAUDE = join(ROOT, `resources/bin/${process.platform}-${process.arch}/claude`);
const MODEL = 'claude-sonnet-5-6';
const RECEIPT = join(import.meta.dirname, 'receipt.json');
// The bot has none of these, but for ToolSearch in its own chat: without it every tool's description is
// in view from the start, as the app has it there.
const NOT_THE_BOTS = ['Agent', 'Skill', 'Glob', 'Grep', 'ToolSearch'];

// What vitest.setup.ts does for tests: no Electron is downloaded, nothing of the real Frink is read, and
// crash reporting, which needs a running one, stays out.
process.env.ELECTRON_OVERRIDE_DIST_PATH = join(ROOT, 'node_modules/.electron-eval-sentinel');
process.env.FRINK_HOME = OUT;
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
    only: { type: 'string', multiple: true },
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

/** What tools really answer in each case, by the names of the case and the tool. */
type Real = Map<string, Map<string, string>>;
type Side = { folder: string; real: Real };

/** What each tool answers in a case, and what of it is real; null when `root` can't give a real answer. */
async function answersIn(root: string, { answers, real = {} }: Case) {
  const madeUp = Object.entries<string>({ ...ANSWERS, ...answers });
  const given = new Map<string, Answer>(
    madeUp.map(([tool, text]) => [tool, { text, isError: false }]),
  );
  const said = new Map<string, string>();
  for (const [tool, calls] of Object.entries(real)) {
    const answer = await readRealAnswer(root, calls);
    if (!answer) return null;
    given.set(tool, answer);
    said.set(tool, answer.text);
  }
  return { given, real: said };
}

/** Writes the cases, and returns what tools really answer in them. */
async function writePlugin(folder: string, root: string): Promise<Real> {
  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), content);
  };
  const chat = await readChat(root, folder);
  const job = await readJob(root);
  const real: Real = new Map();
  write('.claude-plugin/plugin.json', JSON.stringify({ name: 'frink', version: '0.0.0' }));
  write('.mcp.json', JSON.stringify({ mcpServers: { frink: { command: 'false' } } }));
  for (const [name, each] of Object.entries<Case>(CASES)) {
    const answers = await answersIn(root, each);
    // Only on the base: with a made-up answer there, any new one would look better.
    if (!answers && root !== ROOT) continue;
    if (!answers) throw new Error(`${name} could not get a real answer it needs.`);
    real.set(name, answers.real);
    const { prompt, tools } =
      'job' in each ? job : { ...chat, tools: [...chat.tools, ...MAIL_TOOLS] };
    const head = { max_turns: 15, timeout_seconds: 120, append_system_prompt: prompt };
    write(
      `evals/${name}/prompt.md`,
      markdown(head, 'job' in each ? job.message(each.job) : each.ask),
    );
    write(`evals/${name}/mocks/frink/_tools.json`, JSON.stringify({ tools }));
    for (const { name: tool } of tools) {
      const { text, isError } = answers.given.get(tool) ?? {
        text: 'That did not work.',
        isError: true,
      };
      write(
        `evals/${name}/mocks/frink/${tool}.md`,
        markdown({ type: 'fixed', error: isError }, text),
      );
    }
    for (const [title, grader] of Object.entries(each.graders)) {
      const { criteria, ...rest } = { criteria: undefined, ...inFull(grader) };
      write(`evals/${name}/graders/${title}.md`, markdown(rest, criteria));
    }
  }
  return real;
}

/** Writes the cases with what the source in `root` tells the bot. */
async function prepare(side: string, root: string): Promise<Side> {
  const folder = join(OUT, side);
  mkdirSync(folder, { recursive: true });
  return { folder, real: await writePlugin(folder, root) };
}

async function runCases({ folder }: Side): Promise<EvalResult> {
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

function note(now: Pieces, proofs: ReadonlyMap<string, Proof>): void {
  const receipt = withProof(readReceipt(), now, proofs);
  writeFileSync(RECEIPT, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`\nNoted in receipt.json, to commit: ${[...proofs.keys()].join(', ')}`);
}

const LINES_SHOWN = 4;
const LINE_MAX = 160;

/** The piece, with the first lines of it that changed. */
function described(piece: string, now: Pieces, base: Pieces): string {
  const { added, gone } = changeIn(piece, now, base);
  const lines = [...added.map((line) => `+ ${line}`), ...gone.map((line) => `- ${line}`)];
  const shown = lines.slice(0, LINES_SHOWN).map((line) => `\n    ${line.slice(0, LINE_MAX)}`);
  return `  ${piece}${shown.join('')}`;
}

function check(now: Pieces, base: Pieces): void {
  const missing = missingProof(now, base, readReceipt());
  if (missing.length === 0)
    return console.log('What the bot is told was tried, or did not change.');
  console.error(`Changed, but not tried on a real model as it is now:
${missing.map((piece) => described(piece, now, base)).join('\n')}
Run \`bun run eval:bot --base origin/main\` and commit receipt.json. CONTRIBUTING.md says how, and what to
do for a text the bot doesn't read, under "What the bot is told". A run needs a Claude login: without
one, ask a maintainer.`);
  process.exitCode = 1;
}

/** What tools really answered the bot in each case, of those a grader saw it use. */
function heardIn({ cases }: EvalResult, { real }: Side): Heard {
  const graders = new Map(Object.entries<Case>(CASES).map(([name, each]) => [name, each.graders]));
  return new Map(
    cases.map(({ name, arms }) => {
      const answers = [...(real.get(name) ?? [])];
      const heard = answers.filter(([tool]) => wasCalled(tool, graders.get(name) ?? {}, arms.with));
      return [name, heard.map(([, text]) => text).join('\n')];
    }),
  );
}

/** Tries the cases on each side, and says how each came out. */
async function tryCases(sides: Side[]) {
  const results = await Promise.all(sides.map(runCases));
  const [now, base] = results;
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
  return { verdicts, heard: results.map((result, side) => heardIn(result, sides[side])) };
}

if (values.untried?.trim() === '')
  throw new Error('Say why it need not be tried: --untried "a typo"');
const isFree = values.check || values.untried !== undefined;
// Both are ready before either starts: a base that can't be read costs nothing.
const sides = isFree ? [] : [await prepare('now', ROOT)];
if (!values.base) {
  if (isFree) throw new Error('Say what to compare with: --base origin/main');
  await tryCases(sides);
} else {
  const now = await readPieces(ROOT, OUT);
  const base = await withBase(values.base, async (source) => {
    if (!isFree) sides.push(await prepare('base', source));
    return readPieces(source, OUT);
  });
  const receipt = readReceipt();
  if (values.check) check(now, base);
  else if (values.untried) {
    const { untried, only } = values;
    const pieces = piecesNamed(missingProof(now, base, receipt), only);
    note(now, new Map(pieces.map((piece) => [piece, { untried }])));
  } else {
    const { verdicts, heard } = await tryCases(sides);
    // A reason given for the words a piece has now still holds. What a case showed is shown again.
    const isSettled = (piece: string) =>
      receipt[piece]?.hash === hashIn(now, piece) && !('shownBy' in receipt[piece]);
    const pieces = changedPieces(now, base).filter((piece) => !isSettled(piece));
    const thatHad = (piece: string, cases: string[]) =>
      casesWith(changeIn(piece, now, base), cases, heard[0], heard[1]);
    const proofs = proveEach(pieces, verdicts, thatHad, values.reason);
    const isWhole = values.case === '*' && pieces.length > 0;
    if (isWhole && 'refused' in proofs)
      console.log(`\nNothing noted in receipt.json: ${proofs.refused}.`);
    else if (isWhole && !('refused' in proofs)) note(now, proofs);
  }
}
