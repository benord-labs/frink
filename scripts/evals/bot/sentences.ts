import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

// The sentences the source holds outside the prompts, such as what a tool answers the bot.

const LIB = 'src/main/lib';
const READ = [
  'bot/**/*.ts',
  'mcp/{ask-agent,browser-tools,secret-request,show-pictures}/**/*.ts',
  'mcp/dynamic-chat-server.ts',
  'sub-agents/message.ts',
  'browser/{control/ownership,dev-servers/resolve-dev-server,driver/run-action}.ts',
  'browser/{logins/page-code,safety/untrusted-content}.ts',
];
// Tests, and what answers the owner's apps, not the bot.
const LEFT_OUT = /\.test\.ts$|bot\/(test-host|requests|server)\.ts$|bot\/read\//;

/** Fewer words are labels, keys and short replies such as "Set." */
const FEWEST_WORDS = 5;
export const isSentence = (text: string): boolean =>
  text.trim().split(/\s+/).length >= FEWEST_WORDS;

/** Stands for what is filled in when the program runs. */
const HOLE = '{}';

const onOneLine = (text: string) => text.replaceAll(/\s+/g, ' ');

/** Whether a text has a sentence in it, whatever was filled in. */
export function hasSentence(text: string, sentence: string): boolean {
  const line = onOneLine(text);
  let from = 0;
  return sentence.split(HOLE).every((part) => {
    const at = line.indexOf(part, from);
    from = at + part.length;
    return at !== -1;
  });
}

/** Whether a sentence says enough by itself to be told from another one. */
export const isPlain = (sentence: string): boolean => sentence.split(HOLE).some(isSentence);

const isLog = (node: ts.Node) =>
  ts.isCallExpression(node) && /^(log|console)\./.test(node.expression.getText());

const isSum = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** The whole text that a literal, or several put together, comes to; null for anything else. */
function textOf(node: ts.Node): string | null {
  if (ts.isParenthesizedExpression(node)) return textOf(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (isSum(node)) return [node.left, node.right].map((side) => textOf(side) ?? HOLE).join('');
  if (!ts.isTemplateExpression(node)) return null;
  return [node.head, ...node.templateSpans.map(({ literal }) => literal)]
    .map(({ text }) => text)
    .join(HOLE);
}

/** Each text of a few words or more in a piece of TypeScript, on one line. SQL is not one. */
export function sentencesIn(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node, isPart = false): void => {
    if (isLog(node) || ts.isTaggedTemplateExpression(node)) return;
    const text = textOf(node);
    if (text !== null && !isPart) found.push(text);
    // The sides of a sum are in its text already, but not what is filled in.
    const areParts = text !== null && !ts.isTemplateExpression(node);
    ts.forEachChild(node, (child) => visit(child, areParts));
  };
  visit(ts.createSourceFile('source.ts', source, ts.ScriptTarget.Latest, true));
  return found.filter(isSentence).map(onOneLine);
}

/** The sentences of each file in `root` that a chat or a job of the bot may be answered with. */
export function readSentences(root: string): Map<string, string[]> {
  const files = globSync(READ, { cwd: join(root, LIB) }).filter((file) => !LEFT_OUT.test(file));
  return new Map(
    files.map((file) => [file, sentencesIn(readFileSync(join(root, LIB, file), 'utf8')).sort()]),
  );
}
