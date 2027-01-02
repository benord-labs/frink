/* eslint-disable max-lines */
/**
 * Bash parser for v2 permission gating. Pure, no I/O. Never denies syntax:
 * what it cannot analyse is exact-match-only (bash-command-permission-safety-tier).
 */

import { type ParseEntry, parse } from 'shell-quote';
import { z } from 'zod';
import {
  type Chunk,
  LIVE_HEREDOC,
  maskText,
  ODD_NAME,
  type Open,
  splitRaw,
  toShellQuoteText,
  UNSURE,
} from './shell-text';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SubCommand = {
  /** Original source slice for this subcommand. Verbatim — fixes `$1` rendering. */
  raw: string;
  /** shell-quote tokens for this subcommand (operators already stripped at split time). */
  tokens: ParseEntry[];
  /** Redirections like `> /dev/null`, `2>&1`, stripped from `tokens`. */
  redirections: string[];
  /** Leading `KEY=value` SAFE_ENV_VARS assignments, stripped from `tokens`. */
  envAssignments: Record<string, string>;
  /**
   * True when shell would expand or eval something — `$1`, `$VAR`, `$(...)`,
   * backticks, heredocs (`<<`), process substitution (`<(...)`/`>(...)`).
   * Detection is regex-on-raw because shell-quote@1.8.3 returns `''` for
   * positional args (does NOT emit `{op:'expand', pattern:'1'}` as the
   * source ticket claims). Also true when the text cannot be read with certainty.
   */
  hasExpansion: boolean;
  /** Its output feeds the next part through `|`, so the two run at the same time. */
  pipesOn: boolean;
  /** The command holds a word like `do` or `if`, so this part may run again or not at all. */
  compound: boolean;
};

export type Signature = {
  base: string;
  subcommand?: string;
  fullSignature: string;
  /**
   * Contract for ticket 05 dispatcher: when true, ONLY exact
   * `signature.fullSignature === rule.content` matches. Skip prefix wildcards.
   * Set when hasExpansion, unsafe-env-prefix, or unparseable.
   */
  isExactMatchOnly: boolean;
};

// ---------------------------------------------------------------------------
// SAFE_ENV_VARS
// ---------------------------------------------------------------------------

// TODO(ticket-14): reconcile with claude-code source bashPermissions.ts:378-430
// once available locally. Treating ticket spec as authoritative for now.
export const SAFE_ENV_VARS: ReadonlySet<string> = new Set([
  'NODE_ENV',
  'RUST_BACKTRACE',
  'RUST_LOG',
  'GOARCH',
  'GOOS',
  'PYTHONUNBUFFERED',
  'PYTHONDONTWRITEBYTECODE',
  'CI',
  'CLICOLOR',
  'NO_COLOR',
  'FORCE_COLOR',
  'DEBUG',
  'VERBOSE',
]);

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const FLAGS_WITH_VALUES = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '-o',
  '--output',
  '-f',
  '--file',
]);

/**
 * Matches every shell-expansion form that shell-quote silently drops to `''`
 * or otherwise mangles. Includes:
 * - positional `$1` / `${1}`
 * - named `$var` / `${VAR}` (mixed case, since bash allows lowercase)
 * - special params `$$ $? $@ $* $# $! $- $_`
 * - arithmetic `$[...]`, command sub `$(...)` and bash 5.3's `${ ...; }`
 * - backticks
 * - heredocs `<<`
 * - process sub `<(...)` `>(...)`
 */
const EXPANSION_REGEX = /\$[\w{([?$@*#!-]|`|<<|[<>]\(/;

// Bash env-assignment grammar: identifier = anything. Mixed case allowed.
const ENV_TOKEN_REGEX = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
/** Any assignment, such as `X=1`, `X+=1` or `X[0]=1`. */
const ASSIGNMENT = /^\w+(?:\[[^\]]*\])?\+?=/;

/**
 * Heads whose argument is shell code in one opaque token, so `Bash(eval:*)` would
 * be `Bash(*)`. Exact-match-only; base kept so a prefix DENY still fires.
 */
const EVAL_LIKE_HEADS = new Set([
  'eval',
  'exec',
  'source',
  '.',
  'zmodload',
  'zcompile',
  'autoload',
  'function',
  'repeat',
]);

/**
 * Walk the raw command and return a copy of equal length where single-quoted
 * runs are blanked to spaces, so expansion detection honours POSIX
 * single-quote semantics. A backslash inside single quotes is literal.
 */
function maskSingleQuoted(raw: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let escapeNext = false;
  for (const ch of raw) {
    if (escapeNext) {
      out += ch;
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && !inSingle) {
      out += ch;
      escapeNext = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    out += inSingle ? ' ' : ch;
  }
  return out;
}

type HeredocOpener = {
  start: number;
  end: number;
  delim: string;
  stripTabs: boolean;
  quoted: boolean;
};

/**
 * Anchored at a `<<`: matches the operator + delimiter — `<<EOF`, `<<-EOF`,
 * `<< EOF`, `<<'EOF'`, `<<"EOF"`. The delimiter must be a letter-initial
 * bareword (rejects the `1<<4` left-shift's `4` and `}'`). Read off the RAW
 * line (not the quote-masked copy) so the delimiter inside `<<'EOF'` survives.
 * It must end the word: `<<E"O"F` closes on `EOF`, not on `E`.
 */
const HEREDOC_DELIM_REGEX = /^<<(-?)[ \t]*(['"]?)([A-Za-z_]\w*)\2(?=[\s;&|<>()]|$)/;
/** Leading tabs a `<<-` closer may be indented with. */
const LEADING_TABS_REGEX = /^\t+/;
/** What the shell runs inside the body of a heredoc with an unquoted delimiter. */
const BODY_COMMAND_REGEX = /`|\$\(|\$\{[\s|]/;

/**
 * Locate the single heredoc opener on one command line. `<<` positions are
 * found in the masked copy (so a `<<` inside a comment or a quoted arg, e.g.
 * `awk "x<<4"`, is never seen), but the delimiter is parsed from the raw line
 * so a quoted delimiter `<<'EOF'` still resolves. A digit immediately before
 * `<<` (the C left-shift `1<<4`) is rejected. Returns the operator span
 * [start,end) so callers excise only the `<<delim` token and keep any trailing
 * command. Returns null unless EXACTLY one opener is present.
 */
function findHeredocOpener(line: string, masked: string): HeredocOpener | null {
  let found: HeredocOpener | null = null;
  for (let k = masked.indexOf('<<'); k !== -1; k = masked.indexOf('<<', k + 2)) {
    const prev = line[k - 1];
    if (prev >= '0' && prev <= '9') continue; // `1<<4` left-shift, not a heredoc
    const m = HEREDOC_DELIM_REGEX.exec(line.slice(k));
    if (!m) continue;
    if (found) return null; // >1 opener on the line — conservative skip
    found = {
      start: k,
      end: k + m[0].length,
      // To the shell a CR is part of the word, so a CRLF opener closes only on a CRLF line.
      delim: line[k + m[0].length] === '\r' ? `${m[3]}\r` : m[3],
      stripTabs: m[1] === '-',
      quoted: m[2] !== '',
    };
  }
  return found;
}

/** A line whose last backslash is not itself escaped, so the shell joins the next one to it. */
const JOINS_NEXT = /(?<!\\)(?:\\\\)*\\$/;

/** The line that closes a heredoc: one exactly equal to its delimiter, after any joined lines. */
function findCloser(lines: string[], from: number, opener: HeredocOpener): number {
  let joined = '';
  for (let at = from; at < lines.length; at++) {
    const text = joined + lines[at];
    const line = opener.stripTabs ? text.replace(LEADING_TABS_REGEX, '') : text;
    if (line === opener.delim) return at;
    // Past the delimiter's length it can't match, so the rest need not be kept.
    const joins = !opener.quoted && JOINS_NEXT.test(lines[at]);
    joined = joins ? line.slice(0, -1).slice(0, opener.delim.length + 1) : '';
  }
  return -1;
}

/** How many brackets are still open since a `((`, `$[` or `a[`; 0 outside arithmetic. */
function arithmeticDepth(masked: string, depth: number): number {
  for (const [bracket] of masked.matchAll(/\(\(|[\w$]\[|[()[\]]/g)) {
    if (bracket === ')' || bracket === ']') depth = Math.max(0, depth - 1);
    else if (depth > 0 || bracket.length > 1) depth += bracket === '((' ? 2 : 1;
  }
  return depth;
}

/** An unquoted body runs its substitutions. */
function bodyIsLive(lines: string[], opener: HeredocOpener): boolean {
  return !opener.quoted && BODY_COMMAND_REGEX.test(lines.join('\n').replace(/\\[^]/g, ''));
}

/**
 * The opener line without its `<<delim` token; the text before AND after it stays. A live body
 * leaves a mark in its place that no allow rule matches and that is no argument.
 */
function dropHeredoc(line: string, opener: HeredocOpener, body: string[]): string {
  const stand = bodyIsLive(body, opener) ? ` ${LIVE_HEREDOC} ` : '';
  return (line.slice(0, opener.start) + stand + line.slice(opener.end)).trimEnd();
}

/**
 * Remove well-formed heredoc bodies so the surviving command tokenizes to a
 * real signature (`cat > f << EOF\n{body}\nEOF` → `cat > f`). Heredoc bodies
 * are opaque stdin, not shell code — keeping them makes shell-quote choke AND
 * lets splitRaw mis-split a body containing `;`/`|` into phantom subcommands.
 * Only the `<<delim` operator span is dropped (trailing commands on the opener
 * line survive and stay checked), and only when a matching closer line exists.
 * Conservative: no opener / no closer / >1 opener per line → returned unchanged,
 * so the command keeps today's exact-match-only treatment.
 */
function exciseHeredocBodies(command: string, hashComments = false): string {
  if (!command.includes('<<')) return command;
  const lines = command.split('\n');
  const out: string[] = [];
  let open: Open = '';
  let arithmetic = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = maskText(lines[i], { startsIn: open, hashComments });
    open = line.open === '#' ? '' : line.open;
    // The body starts after the whole command line, so an unfinished line hides where.
    const unfinished = open !== '' || lines[i].endsWith('\\');
    const opener = unfinished ? null : findHeredocOpener(lines[i], line.masked);
    const before = arithmeticDepth(line.masked.slice(0, opener?.start), arithmetic);
    arithmetic = arithmeticDepth(line.masked, arithmetic);
    // In arithmetic `<<` shifts a number, and after a `#` it may be a comment.
    if (!opener || before > 0 || line.masked.slice(0, opener.start).includes(UNSURE)) {
      out.push(lines[i]);
      continue;
    }
    const closerIdx = findCloser(lines, i + 1, opener);
    if (closerIdx === -1) {
      // Unterminated heredoc — bash consumes the rest as its (opaque) body, so
      // append it FLATTENED (splitRaw separates on a newline, which would burst
      // a body into a phantom sub per line) and stop. The break bounds cost to
      // O(n): else many closer-less openers each re-scan to the end (O(n²)).
      out.push(lines.slice(i).join(' ').split('\r').join(' '));
      break;
    }
    out.push(dropHeredoc(lines[i], opener, lines.slice(i + 1, closerIdx)));
    i = closerIdx; // skip the body lines + the closer line
  }
  return out.join('\n');
}

/**
 * Opener of a provably-literal heredoc substitution: `$(cat <<'DELIM'` or
 * `$(cat <<\DELIM` (optionally `<<-`). The delimiter MUST be single-quoted or
 * backslash-escaped — that is what makes the body literal text in bash (no
 * expansion, no nested substitution). An unquoted `<<DELIM` never matches.
 * `'+` tolerates doubled quotes (`''EOF''`) some agent toolchains emit.
 */
const SAFE_HEREDOC_SUB_REGEX = /\$\(cat[ \t]*<<(-?)[ \t]*(?:'+([A-Za-z_]\w*)'+|\\([A-Za-z_]\w*))/g;
const OPEN_PAREN_AFTER_DELIM_REGEX = /^[ \t]*\)/;
const HORIZONTAL_WS_ONLY_REGEX = /^[ \t]*$/;
/**
 * Candidate-opener cap. Real commands carry 1-2 substitutions (commit / pr
 * body); a command with more is pathological, and each candidate costs a
 * line scan to its closer — leave the command exact-match-only instead of
 * burning main-process CPU (the same O(n) discipline as exciseHeredocBodies).
 */
const MAX_SAFE_HEREDOC_CANDIDATES = 32;

/**
 * Strip `$(cat <<'DELIM' … DELIM\n)` (provably literal body) so the commit idiom
 * yields a reusable `git commit` prefix signature; null when nothing safe matched.
 */
/**
 * Closing-delimiter matching mirrors bash: the FIRST line equal to the delimiter
 * closes it (`<<-` strips tabs), with `)` trailing that line or alone on the next.
 */
/**
 * Walk body lines from `bodyStart` via indexOf — no tail copy, so a
 * closer-less opener costs one bounded pass (the same O(n) discipline
 * exciseHeredocBodies documents for its closer scan). The FIRST line starting
 * with the delimiter decides the outcome (bash never skips past an early
 * closer to a later one): inline `EOF)` or `EOF` + `)` leading the next line
 * close the substitution; anything else (trailing content after the
 * delimiter) is not the safe pattern. Returns the index one past the closing
 * `)`, or -1.
 */
function findSubstitutionEnd(
  command: string,
  bodyStart: number,
  delimiter: string,
  stripTabs: boolean,
): number {
  let lineStart = bodyStart;
  while (lineStart <= command.length) {
    let lineEnd = command.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = command.length;
    const rawLine = command.slice(lineStart, lineEnd);
    const line = stripTabs ? rawLine.replace(LEADING_TABS_REGEX, '') : rawLine;
    if (!line.startsWith(delimiter)) {
      lineStart = lineEnd + 1;
      continue;
    }
    const afterDelim = line.slice(delimiter.length);
    if (OPEN_PAREN_AFTER_DELIM_REGEX.test(afterDelim)) {
      return command.indexOf(')', lineStart) + 1; // inline `EOF)` form
    }
    if (afterDelim === '' && lineEnd < command.length) {
      let nextLineEnd = command.indexOf('\n', lineEnd + 1);
      if (nextLineEnd === -1) nextLineEnd = command.length;
      if (OPEN_PAREN_AFTER_DELIM_REGEX.test(command.slice(lineEnd + 1, nextLineEnd))) {
        return command.indexOf(')', lineEnd + 1) + 1; // `EOF` alone, `)` next line
      }
    }
    return -1;
  }
  return -1;
}

/**
 * Validate one regex candidate: the index just past its closing `)`, or -1. The opener
 * line must end right after the delimiter — trailing content (e.g.
 * `; rm -rf /`) means this is not the simple safe pattern.
 */
function safeHeredocEnd(command: string, match: RegExpExecArray): number {
  if (match.index > 0 && command[match.index - 1] === '\\') return -1; // escaped \$( is literal
  const delimiter = match[2] || match[3];
  if (!delimiter) return -1;
  const operatorEnd = match.index + match[0].length;
  const openLineEnd = command.indexOf('\n', operatorEnd);
  if (openLineEnd === -1) return -1;
  if (!HORIZONTAL_WS_ONLY_REGEX.test(command.slice(operatorEnd, openLineEnd))) return -1;
  return findSubstitutionEnd(command, openLineEnd + 1, delimiter, match[1] === '-');
}

/** A heredoc opener left in the text: what follows may be its body. */
const OPEN_HEREDOC = /(?<!<)<<(?!<)/;
/** A plain word put where a substitution was, to see what the shell would read it as. */
const STAND_IN = 'frink_stand_in';

/**
 * Whether a word at the end of `text` is only an argument: not the command itself, a value
 * assigned to a variable, or where a redirect goes, since there its content decides what happens.
 */
function endsInArgument(text: string): boolean {
  const before = exciseHeredocBodies(text);
  const { masked, open } = maskText(before);
  if ((open && open !== '"') || OPEN_HEREDOC.test(masked)) return false;
  const sub = readChunk(splitRaw(before + STAND_IN + open).slice(-1)[0]);
  const { base } = extractSignature(sub);
  // A redirect's target is not among the tokens.
  if (sub.hasExpansion || !JSON.stringify(sub.tokens).includes(STAND_IN)) return false;
  return base !== '' && !base.includes(STAND_IN) && !ASSIGNMENT.test(base);
}

export function stripSafeHeredocSubstitutions(command: string): string | null {
  let result = '';
  let cursor = 0;
  let candidates = 0;
  for (const match of command.matchAll(SAFE_HEREDOC_SUB_REGEX)) {
    if (++candidates > MAX_SAFE_HEREDOC_CANDIDATES) return null;
    const end = safeHeredocEnd(command, match);
    if (end === -1) continue;
    // Opens inside the last one: that text was literal, so stay exact-match-only.
    if (match.index < cursor) return null;
    const before = result + command.slice(cursor, match.index);
    if (!endsInArgument(before)) continue;
    // Unquoted, an empty string keeps the place, so the text around it does not join up.
    result = maskText(before).open ? before : `${before}''`;
    cursor = end;
  }
  return cursor === 0 ? null : result + command.slice(cursor);
}

/**
 * Extract leading `KEY=value` env assignments from string tokens, but only
 * for entries in `SAFE_ENV_VARS`. Unsafe `KEY=` tokens are left in place — the
 * matcher should fail prefix wildcards on them (`isExactMatchOnly`).
 */
function stripSafeEnvAssignments(tokens: ParseEntry[]): {
  rest: ParseEntry[];
  envAssignments: Record<string, string>;
} {
  const envAssignments: Record<string, string> = {};
  let i = 0;
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (typeof t !== 'string') break;
    const m = ENV_TOKEN_REGEX.exec(t);
    if (!m) break;
    if (!SAFE_ENV_VARS.has(m[1])) break;
    envAssignments[m[1]] = m[2];
  }
  return { rest: tokens.slice(i), envAssignments };
}

const REDIRECT_OP_REGEX = /^(?:&?>>?|\d?>>?|\d?<|<<<?|&>|>&)$/;
const FD_DIGIT_REGEX = /^\d$/;
const READ_WRITE_TAIL = z.object({ op: z.literal('>') });

/**
 * Strip redirection operators + their target tokens. shell-quote represents
 * `>` `<` `>>` etc. as `{op: '>'}`-shaped objects but also concatenates
 * `2>&1` into a single string token. Handle both.
 */
function stripRedirections(tokens: ParseEntry[]): {
  rest: ParseEntry[];
  redirections: string[];
} {
  const rest: ParseEntry[] = [];
  const redirections: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (typeof t === 'object' && t !== null && 'op' in t && REDIRECT_OP_REGEX.test(t.op)) {
      // shell-quote splits `2>&1` into ['2', {op:'>&'}, '1']. If the previous
      // token in `rest` is a single digit (file descriptor prefix), reclaim it
      // so signature extraction doesn't see a stray '2'.
      const prev = rest[rest.length - 1];
      let fdPrefix = '';
      if (typeof prev === 'string' && FD_DIGIT_REGEX.test(prev)) {
        fdPrefix = prev;
        rest.pop();
      }
      // shell-quote reads the read-write open `<>` as `<` then `>`.
      const readWrite = t.op === '<' && READ_WRITE_TAIL.safeParse(tokens[i + 1]).success;
      if (readWrite) i++;
      const target = tokens[i + 1];
      const targetStr = typeof target === 'string' ? target : '';
      redirections.push(`${fdPrefix}${readWrite ? '<>' : t.op}${targetStr}`);
      if (target !== undefined) i++;
      continue;
    }
    if (typeof t === 'string' && REDIRECT_OP_REGEX.test(t)) {
      redirections.push(t);
      continue;
    }
    rest.push(t);
  }
  return { rest, redirections };
}

const OPEN_PAREN = z.object({ op: z.literal('(') });
const CLOSE_PAREN = z.object({ op: z.literal(')') });
/** A plain word, or one holding a wildcard. */
export const WORD_OR_GLOB = z.union([
  z.string().transform((text) => ({ text, wildcard: false })),
  z.object({ op: z.literal('glob'), pattern: z.string() }).transform(({ pattern }) => ({
    text: pattern,
    wildcard: true,
  })),
]);

/**
 * A word after a closing `)` is a command of its own (`x) rm f`, `ls() { rm f`), and a `(`
 * after a word can hold one: zsh runs the text in `ls *(e:'rm f':)`.
 */
function hidesCommandInParens(tokens: ParseEntry[]): boolean {
  const isWord = (t: ParseEntry) => WORD_OR_GLOB.safeParse(t).success;
  const word = tokens.findIndex(isWord);
  const close = tokens.findIndex((t) => CLOSE_PAREN.safeParse(t).success);
  return (
    (word !== -1 && tokens.slice(word).some((t) => OPEN_PAREN.safeParse(t).success)) ||
    (close !== -1 && tokens.slice(close).some(isWord))
  );
}

function readChunk({ raw, masked, pipesOn, compound }: Chunk): SubCommand {
  const part = { raw, pipesOn, compound };
  let tokens: ParseEntry[];
  try {
    tokens = parse(toShellQuoteText(raw, masked));
  } catch {
    // shell-quote throws on malformed `${` substitutions. Surface as exact-only.
    return { ...part, tokens: [], redirections: [], envAssignments: {}, hasExpansion: true };
  }
  const { rest: noEnv, envAssignments } = stripSafeEnvAssignments(tokens);
  const { rest: noRedir, redirections } = stripRedirections(noEnv);
  const hasExpansion =
    EXPANSION_REGEX.test(maskSingleQuoted(raw)) ||
    masked.includes(UNSURE) ||
    hidesCommandInParens(noRedir);
  return { ...part, tokens: noRedir, redirections, envAssignments, hasExpansion };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function splitCommand(command: string): SubCommand[] {
  // Strip provably-literal `$(cat <<'DELIM'…)` substitutions BEFORE excising
  // heredoc bodies: for a bare (unquoted-context) substitution the excise pass
  // would consume the body and break range detection. Then excise remaining
  // heredoc bodies: they are opaque stdin, and splitRaw would otherwise
  // mis-split a body containing `;`/`|` into phantom subcommands.
  const cleaned = stripSafeHeredocSubstitutions(command) ?? command;
  const parts = splitRaw(exciseHeredocBodies(cleaned));
  if (maskText(cleaned).doubtful) {
    // Checked both ways, so neither reading of that `#` can hide a command from a rule.
    const seen = new Set(parts.map((part) => part.raw));
    const others = splitRaw(exciseHeredocBodies(cleaned, true), true);
    parts.push(...others.filter((part) => !seen.has(part.raw)));
  }
  return parts.map(readChunk);
}

export function extractSignature(sub: SubCommand): Signature {
  const words = sub.tokens.flatMap((t) => WORD_OR_GLOB.safeParse(t).data ?? []);
  // Walk past unsafe assignments. (Safe ones were already stripped into envAssignments.)
  const firstName = words.findIndex((word) => !ASSIGNMENT.test(word.text));
  const baseIdx = firstName === -1 ? words.length : firstName;
  if (words.length === 0 || words[baseIdx]?.wildcard) {
    // Keep the raw text: a command the tokenizer could not read (zsh-only forms like `${(%)x}`),
    // or one named by a wildcard (`/bin/r?`), is still approvable by a rule quoting it exactly.
    return { base: '', fullSignature: sub.raw, isExactMatchOnly: true };
  }
  const base = words[baseIdx]?.text ?? '';
  let subcommand: string | undefined;
  for (let i = baseIdx + 1; i < words.length; i++) {
    const { text: tok, wildcard } = words[i];
    if (wildcard) continue;
    if (tok.startsWith('-')) {
      if (FLAGS_WITH_VALUES.has(tok)) i++;
      continue;
    }
    subcommand = tok;
    break;
  }
  // Expansion, an unsafe `KEY=` prefix and eval-like heads all keep base+subcommand
  // so an explicit prefix DENY still fires; exact-match-only stops a prefix ALLOW.
  if (sub.hasExpansion || baseIdx > 0 || ODD_NAME.test(base) || EVAL_LIKE_HEADS.has(base)) {
    return { base, subcommand, fullSignature: sub.raw, isExactMatchOnly: true };
  }
  return {
    base,
    subcommand,
    fullSignature: subcommand ? `${base} ${subcommand}` : base,
    isExactMatchOnly: false,
  };
}
