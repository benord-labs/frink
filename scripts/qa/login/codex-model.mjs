// fallow-ignore-file unused-file -- used by flows `devkit machine run` runs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const textOf = (content) =>
  Array.isArray(content) ? content.map(({ text }) => text ?? '').join('') : (content ?? '');

/** What Frink tells an agent whose turn it starts again once the login was typed. */
const GO_ON = 'The login for ';

/** The name Codex gave one of Frink's tools; it may keep them in a group. */
function toolCalled(name, tools) {
  for (const one of tools) {
    if (one.type === 'function' && one.name.endsWith(name)) return { name: one.name };
    const inside = one.tools?.find((tool) => tool.name.endsWith(name));
    if (inside) return { name: inside.name, namespace: one.name };
  }
  return null;
}

/** The next thing an agent does that has to sign in: open the page, ask for the login, read it. */
function nextItem({ input, tools = [] }) {
  const from = input.findLastIndex(({ role }) => role === 'user');
  const message = textOf(input[from]?.content);
  const url = message.match(/Sign in at (\S+)/)?.[1];
  const signIn = [
    ['browser_login', {}],
    ['browser_snapshot', {}],
  ];
  const calls = message.includes(GO_ON)
    ? signIn
    : url
      ? [['browser_open', { url }], ...signIn]
      : [];
  const results = input
    .slice(from)
    .filter(({ type }) => type === 'function_call_output')
    .map(({ output }) => textOf(output));
  const id = `item_${input.length}`;
  const say = (text) => {
    const content = [{ type: 'output_text', text, annotations: [] }];
    return { id, type: 'message', role: 'assistant', status: 'completed', content };
  };
  if (results.at(-1)?.includes('have not typed it yet')) {
    return say('I need your login for this site. Type it into the popup and I will go on.');
  }
  const next = calls[results.length];
  if (!next)
    return say(results.at(-1)?.match(/Your order arrives on \w+/)?.[0] ?? 'Nothing to do.');
  const listed = [...tools, ...input.flatMap((one) => one.tools ?? [])];
  const call_id = `call_${input.length}`;
  const named = toolCalled(next[0], listed);
  if (!named) {
    // With many tools, Codex lists only a search for them.
    assert.ok(
      !input.slice(from).some((one) => one.type === 'tool_search_output'),
      'no browser tools',
    );
    const query = { query: 'frink browser open page, sign in, snapshot', limit: 20 };
    const search = { execution: 'client', status: 'completed', arguments: query };
    return { id, call_id, type: 'tool_search_call', ...search };
  }
  const args = JSON.stringify(next[1]);
  return { id, call_id, type: 'function_call', status: 'completed', ...named, arguments: args };
}

/** A scripted model for the real Codex program, on this computer only. Its Codex home holds a made-up
 * key and points at it, so nothing goes to a real account. `heard` is every request, as text. */
export async function openCodexModel(home) {
  const heard = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (request.method !== 'POST') return response.writeHead(404).end();
    heard.push(body);
    const item = nextItem(JSON.parse(body));
    const id = `resp_${heard.length}`;
    const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
    // Frink shows a reply from its pieces, so the words are sent as one first.
    const words = item.type === 'message' && textOf(item.content);
    const begun = { ...item, status: 'in_progress', content: [] };
    const events = [
      { type: 'response.created', response: { id } },
      ...(words ? [{ type: 'response.output_item.added', output_index: 0, item: begun }] : []),
      ...(words ? [{ type: 'response.output_text.delta', item_id: item.id, delta: words }] : []),
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id, status: 'completed', output: [item], usage } },
    ];
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'made-up' }));
  writeFileSync(
    join(home, 'config.toml'),
    `model_provider = "scripted"
check_for_update_on_startup = false
[analytics]
enabled = false
[model_providers.scripted]
name = "Scripted"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
`,
  );
  return { heard, close: () => server.close() };
}
