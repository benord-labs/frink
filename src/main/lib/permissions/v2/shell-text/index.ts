/** Reads a shell command as text: what is quoted, what is a comment, where commands end. */

/** What the shell is inside of: plain text, a quote (`$'` is one that reads escapes), or a comment. */
export type Open = '' | "'" | "$'" | '"' | '#';
/** `comments`: where each comment that shares its line with a command starts.
 * `doubtful`: a `#` was read as text that may start a comment, so read it the other way too. */
type MaskedText = { masked: string; open: Open; comments: number[]; doubtful: boolean };

/** Stands in a mask for text whose meaning is unsure; its subcommand becomes exact-match-only. */
export const UNSURE = '`';
/** Stands in a mask for each half of a backslash-newline that the shell drops to join two lines. */
const JOINED = '\f';
/** Put where a heredoc whose text runs commands was. No command can hold it, so no rule can match. */
export const LIVE_HEREDOC = '\0';
const META = ' \t\r\n;&|<>()#';
/** Inside these a `#` may not reach the end of the line, and where they end is not worked out. */
const NESTED_OPENER = /^(?:`|\$[^\w\s'"]|[<>]\()/;
/** `$'…\'…'`: the only string where a backslash keeps a single quote from closing. */
const ESCAPED_ANSI_QUOTE = /\$'(?:[^'\\]|\\[^])*?\\'/y;

function hasEscapedAnsiQuote(text: string, at: number): boolean {
  ESCAPED_ANSI_QUOTE.lastIndex = at;
  return ESCAPED_ANSI_QUOTE.test(text);
}

/** The text just before `at`, with a newline standing for the start. */
function textBefore(text: string, at: number): string {
  return (at < 64 ? '\n' : '') + text.slice(Math.max(0, at - 64), at);
}

/** What stands before a `(` that opens a subshell. */
const SUBSHELL_BEFORE = /[;&|\n(][ \t]*$/;

/**
 * Whether unquoted text from here on may not read as commands: arithmetic, an array index, a zsh
 * pattern, or anything past an escaped `$'` quote, where the quotes may be misread.
 */
function opensUnsureText(text: string, at: number): boolean {
  if (text[at] === '[') return /[^\s[]/.test(text[at - 1] ?? ' ');
  if (text[at] !== '(') return hasEscapedAnsiQuote(text, at);
  return text[at + 1] === '(' || !SUBSHELL_BEFORE.test(textBefore(text, at));
}

/** How an unquoted character shows in the mask. */
function maskPlain(text: string, at: number): string {
  if (text[at] === LIVE_HEREDOC) return UNSURE;
  const unsure =
    text[at] === '#' ? /[\s();&|]/.test(text[at - 1] ?? '') : hasEscapedAnsiQuote(text, at);
  return unsure ? UNSURE : text[at];
}

/** Where the reader is: what it is inside of, and whether a `#` here would start a comment. */
type Reading = Omit<MaskedText, 'masked'> & {
  wordStart: boolean;
  nested: boolean;
  /** Whether the last character was a `$` that a quote here would belong to. */
  dollar: boolean;
};

/** Masks a backslash and the character after it. */
function maskEscape(next: string, reading: Reading): string {
  const joinsLines = next === '\n' && reading.open !== "$'";
  reading.wordStart &&= joinsLines;
  if (joinsLines) return JOINED + JOINED;
  reading.dollar = false;
  return `\\${next && (reading.open || META.includes(next)) ? ' ' : next}`;
}

/** Masks a character inside a quote or comment, which closes on its own quote or a newline. */
function maskInside(ch: string, reading: Reading): string {
  const inComment = reading.open === '#';
  const closer = inComment ? '\n' : reading.open.slice(-1);
  if (ch === closer) reading.open = '';
  else if (!inComment) return ' ';
  reading.wordStart = inComment;
  return closer;
}

/** Masks a character outside quotes and comments, which may open one. */
function maskCode(text: string, at: number, reading: Reading): string {
  const ch = text[at];
  if (ch === "'" || ch === '"') {
    reading.open = ch === "'" && reading.dollar ? "$'" : ch;
    reading.wordStart = false;
    reading.dollar = false;
    return ch;
  }
  reading.doubtful ||= ch === '#' && reading.wordStart && reading.nested;
  if (ch === '#' && reading.wordStart && !reading.nested) {
    reading.open = '#';
    if (!/\n[ \t]*$/.test(textBefore(text, at))) reading.comments.push(at);
    return '\n';
  }
  reading.wordStart = ' \t\n;&|'.includes(ch);
  // `$$` is a value of its own, so a quote after it is a plain one.
  reading.dollar = ch === '$' && !reading.dollar;
  return maskPlain(text, at);
}

/** An equal-length copy of `text`: quoted text and escaped operators blanked, comments turned into
 * newlines. `hashComments` also reads a doubtful `#` as a comment. */
export function maskText(
  text: string,
  { startsIn = '', hashComments = false }: { startsIn?: Open; hashComments?: boolean } = {},
): MaskedText {
  let masked = '';
  const reading: Reading = {
    open: startsIn,
    comments: [],
    doubtful: false,
    wordStart: true,
    nested: false,
    dollar: false,
  };
  for (let i = 0; i < text.length; i++) {
    const literal = reading.open === "'" || reading.open === '#';
    if (text[i] === '\\' && !literal) {
      masked += maskEscape(text[++i] ?? '', reading);
      continue;
    }
    const pair = text.slice(i, i + 2);
    reading.nested ||=
      !hashComments &&
      (reading.open
        ? reading.open === '"' && NESTED_OPENER.test(pair)
        : NESTED_OPENER.test(pair) || opensUnsureText(text, i));
    masked += reading.open ? maskInside(text[i], reading) : maskCode(text, i, reading);
  }
  const { open, comments, doubtful } = reading;
  return { masked, open, comments, doubtful };
}

/** `raw` with every quoted run blanked, at equal length. */
export function maskQuoted(raw: string): string {
  return maskText(raw).masked;
}

/** `$'` or `$"` holding no escape, so the `$` can go and the text reads the same. */
const PLAIN_DOLLAR_QUOTE = /\$(?:"|'[^'\\]*')/y;

/** `raw` with what shell-quote reads differently from a shell rewritten to mean the same. */
export function toShellQuoteText(raw: string, masked: string): string {
  return raw.replace(/\\[^]|[#$\0]/g, (text, at) => {
    // Inside single quotes the pair is part of the name.
    if (text === '\\\n') return masked[at] === JOINED ? '' : text;
    if (text === LIVE_HEREDOC) return '';
    // Comments are gone, but shell-quote reads a `#` inside a word as one too.
    if (text === '#') return masked[at] === '#' ? '\\#' : text;
    PLAIN_DOLLAR_QUOTE.lastIndex = at;
    return text === '$' && masked[at] === '$' && PLAIN_DOLLAR_QUOTE.test(raw) ? '' : text;
  });
}

/** A lone `&` ends a command too, but not as part of `&>`, `>&`, `<&` or `|&`. */
const SEPARATOR = /&&|\|\||[;|]|[\n\r]+|(?<![<>|])&(?!>)/g;
const RESERVED_WORD = '(?:do|then|else|elif|if|while|until|!|\\{)';
/**
 * A command word only the shell can work out: `$'\162m'`, `rm}` where zsh closes a block,
 * `a[1 + 1]=2 rm`, the pattern `[r]m`, or a keyword such as `do` joined from two lines.
 */
export const ODD_NAME = new RegExp(`[$}]|\\w\\[|\\[[^[]|^${RESERVED_WORD}$`);
/** A block's end, `for x` with no list, or `(`: a reserved word may follow each with no `;`. */
const BEFORE_WORD =
  '(?:(?:done|fi|esac|\\}(?:\\s+always)?)\\s+)+|(?:for|select)\\s+\\w+\\s+|(?:\\(\\s*)+';
/** Blanks and the words that only introduce the command that really runs. */
const LEADING_WORDS = new RegExp(
  `^(?:\\s|${RESERVED_WORD}(?=[\\s(]|$)|(?:${BEFORE_WORD})(?=(?:${RESERVED_WORD}|for|select)(?:[\\s(]|$)))*`,
);
/** A test, `case` or zsh block closed mid-text: what follows may be a command of its own. */
const CLOSED_THEN_WORD = /\s(?:\]\]|esac|\})\s+(?!&$)\S/;
const CLOSER_THEN_WORD = /\}\s+(?!&$)\S/y;

/** Whether text follows a `}` for a block opened earlier, which zsh lets end a word: `{ ls} …`. */
function closesEarlierBlock(text: string): boolean {
  let depth = 0;
  for (const { 0: brace, index } of text.matchAll(/[{}]/g)) {
    depth += brace === '{' ? 1 : -1;
    CLOSER_THEN_WORD.lastIndex = index;
    if (depth < 0 && CLOSER_THEN_WORD.test(text)) return true;
  }
  return false;
}

/** Zsh loops can run their body with no `do`. */
const LOOP_HEAD = /^(?:time\s+(?:-p\s+)?|\(\s*)*(?:for|foreach|select|repeat)[\s(]/;
/** A loop heading that runs straight into another keyword or, for `repeat`, its command. */
const LOOP_THEN_WORD = new RegExp(
  `${LOOP_HEAD.source}(?:.*\\s)?(?:${RESERVED_WORD}|for|foreach|select|repeat)(?:[\\s(]|$)|^repeat\\s+\\S+\\s+\\S`,
  's',
);

export type Chunk = { raw: string; masked: string; pipesOn: boolean; compound: boolean };

/**
 * What a comment beside a command would run if its `#` were text after all, as in the pattern
 * `[[ a =~ b|# ]]`. Checked too, so mistaking text for a comment never hides a command.
 */
function commandsInComment(comment: string): Chunk[] {
  const parts = comment.split(/[;&|]+/).slice(1);
  const commands = parts.map((part) => part.replace(LEADING_WORDS, '').trim()).filter(Boolean);
  return commands.map((raw) => ({ raw, masked: raw + UNSURE, pipesOn: false, compound: false }));
}

/**
 * Split on unquoted `&&` `||` `;` `|` `&` and newlines (an escaped newline continues the
 * line), dropping comments. A lone `&` stays on its chunk, so callers can see the background.
 */
export function splitRaw(command: string, hashComments = false): Chunk[] {
  const { masked, open, comments } = maskText(command, { hashComments });
  const out: Chunk[] = [];
  let start = 0;
  let compound = false;
  const push = (end: number, pipesOn: boolean) => {
    const lead = LEADING_WORDS.exec(masked.slice(start, end))?.[0] ?? '';
    const from = start + lead.length;
    const raw = command.slice(from, end).trimEnd();
    compound ||= /[^\s!]/.test(lead) || LOOP_HEAD.test(masked.slice(from, end));
    const text = masked.slice(from, end);
    const unsure =
      CLOSED_THEN_WORD.test(text) || LOOP_THEN_WORD.test(text) || closesEarlierBlock(text);
    const read = unsure ? text + UNSURE : text;
    if (raw) out.push({ raw, masked: read, pipesOn, compound });
  };
  for (const { 0: separator, index } of masked.matchAll(SEPARATOR)) {
    push(separator === '&' ? index + 1 : index, separator === '|');
    start = index + separator.length;
  }
  push(command.length, false);
  // A quote that never closes means the quotes were misread somewhere.
  if (open && open !== '#') out[out.length - 1].masked += UNSURE;
  for (const at of comments) {
    const end = command.indexOf('\n', at);
    out.push(...commandsInComment(command.slice(at, end === -1 ? undefined : end)));
  }
  // A loop runs its earlier parts again after its later ones, so the word marks every part.
  return out.map((chunk) => ({ ...chunk, compound }));
}
