import { expect, it } from 'vitest';
import { mcpQuestion, toolOfMcpQuestion, type QuestionPart } from './mcp-question';
import { askedProject, permissionKind, permissionQuestion } from './question';

const words = (parts: QuestionPart[]) => parts.map(({ text }) => text).join('');
const ask = (tool: string, path: string, project: string | null = null) =>
  words(permissionQuestion({ kind: permissionKind(tool, tool === 'Bash'), tool, path, project }));

it.each([
  ['Bash', 'npm test', null, 'Run this command?'],
  ['Edit', '/stockroom/list.ts', 'Stockroom', 'Allow edit in Stockroom?'],
  ['Read', '/etc/hosts', null, 'Allow read for an external path?'],
  ['mcp__desk__send_message', '', null, 'Agent wants to use Send Message (desk)'],
  ['mcp__plugin_posthog_posthog__query', '', null, 'Agent wants to use Query (PostHog)'],
  ['mcp__frink__frink_flows_patch', '', null, 'Let the agent change a Flow?'],
  ['WebFetch', 'https://market.example', null, 'Let the agent use WebFetch?'],
])('%s for %j asks in words', (tool, path, project, question) => {
  expect(ask(tool, path, project)).toBe(question);
});

it('says more of running code on a site than of using it', () => {
  expect(ask('BrowserOrigin', 'https://market.example')).toBe(
    'Let the agent use market.example in the browser? It can read and click there, signed in as you if you are.',
  );
  expect(ask('BrowserEval', 'https://market.example:8443')).toBe(
    'Let the agent run its own code on market.example:8443 in the browser? It can read and change anything there, signed in as you if you are.',
  );
});

it('names a site as it came when it is no address', () => {
  expect(ask('BrowserOrigin', 'stockroom')).toContain('use stockroom in the browser');
});

it('names a project without a name', () => {
  expect(askedProject(' Stockroom ')).toBe('Stockroom');
  expect(askedProject('  ')).toBe('this project');
  expect(askedProject(undefined)).toBe('this project');
});

it('gives back the tool of a question that names one', () => {
  const question = words(mcpQuestion('mcp__desk__send_message', () => 'Desk · mail'));
  expect(toolOfMcpQuestion(question)).toBe('Send Message');
  expect(toolOfMcpQuestion('Run this command?')).toBeNull();
});
