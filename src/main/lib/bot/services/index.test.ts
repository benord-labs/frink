import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { fetchServerDescriptors } from '../../integrations/plugin-node-derivation/schema-cache';
import type { McpToolDescriptor } from '../../mcp/tools-probe';
import { getPluginDefinition } from '../../../../shared/integrations';
import { catalogIdentity } from '../../../../shared/integrations/catalog';
import { connectedServices, servicesLookedIn } from '.';
import { LOOKED_IN } from './names';

type Answer = Awaited<ReturnType<typeof fetchServerDescriptors>>;
const answers = new Map<string, Answer>();
const frink = {
  listConnectedPluginIds: () => new Set(answers.keys()),
  fetchServerDescriptors: async (id: string) => answers.get(id) ?? noAnswer,
};
const noAnswer: Answer = { ok: false, reason: 'timeout' };

const tool = (name: string, annotations?: McpToolDescriptor['annotations']): McpToolDescriptor => ({
  name,
  inputSchema: { type: 'object' },
  annotations,
});
const answersWith = (...tools: McpToolDescriptor[]): Answer => ({
  ok: true,
  byTool: new Map(tools.map((each) => [each.name, each])),
});

beforeEach(() => answers.clear());
afterEach(() => vi.useRealTimers());

describe('what a look may read in the services of the owner', () => {
  it('is a few tools of each, however many it has that read', async () => {
    const read = (name: string) => tool(name, { readOnlyHint: true });
    answers.set('clickup', answersWith(read('clickup_filter_tasks'), read('clickup_get_chat')));
    const [{ reads, others }] = (await connectedServices([], frink)).reached;
    expect(reads.map((name) => name.split('__').at(-1))).toEqual(['clickup_filter_tasks']);
    expect(others.map((name) => name.split('__').at(-1))).toEqual(['clickup_get_chat']);
  });

  it('leaves out a service that holds nothing for them, and does not look for that one alone', async () => {
    answers.set('neon', answersWith(tool('run_sql', { readOnlyHint: true })));
    expect(await connectedServices([], frink)).toEqual({ reached: [], missed: [] });
    expect(servicesLookedIn(frink)).toEqual([]);
    answers.set('gmail', answersWith());
    expect(servicesLookedIn(frink)).toEqual(['Gmail']);
  });

  it('does not even ask a service the owner keeps the bot out of', async () => {
    const asked: string[] = [];
    const listens = {
      ...frink,
      fetchServerDescriptors: (id: string) => (asked.push(id), frink.fetchServerDescriptors(id)),
    };
    answers.set('gmail', answersWith(tool('search_threads', { readOnlyHint: true })));
    answers.set('linear', noAnswer);
    const { reached, missed } = await connectedServices(['Gmail'], listens);
    expect({ reached, missed, asked }).toEqual({
      reached: [],
      missed: ['Linear'],
      asked: ['linear'],
    });
  });

  it.each([...LOOKED_IN])('names tools of %s its catalogue names', (id, tools) => {
    const named = (getPluginDefinition(id)?.contents.actions ?? []).flatMap(({ source }) =>
      source.type === 'provider_mcp' ? (source.toolId ?? []) : [],
    );
    expect([...named, catalogIdentity(id)?.tool]).toEqual(expect.arrayContaining([...tools]));
  });

  it('is only what the service itself marks as reading', async () => {
    answers.set(
      'gmail',
      answersWith(
        tool('search_threads', { readOnlyHint: true, destructiveHint: false }),
        tool('get_thread', { readOnlyHint: true }),
        tool('get.thread', { readOnlyHint: false }),
        tool('list_labels', { readOnlyHint: true }),
        tool('send_message', { readOnlyHint: false, openWorldHint: true }),
        tool('empty_trash', { readOnlyHint: true, destructiveHint: true }),
        tool('no_marks'),
      ),
    );
    const { reached, missed } = await connectedServices([], frink);
    expect(missed).toEqual([]);
    expect(reached).toHaveLength(1);
    const names = (tools: string[]) => tools.map((name) => name.split('__').at(-1));
    // `get.thread`, which may write, gets the same name, so neither is given.
    expect(names(reached[0].reads)).toEqual(['search_threads']);
    expect(names(reached[0].others)).toEqual([
      'get_thread',
      'list_labels',
      'send_message',
      'empty_trash',
      'no_marks',
    ]);
  });

  it('gives nothing of a service that is slow to list its tools, one that sends among them', async () => {
    vi.useFakeTimers();
    const listed = answersWith(
      tool('search_threads', { readOnlyHint: true }),
      tool('send_message'),
    );
    answers.set('gmail', listed);
    const slow = {
      ...frink,
      fetchServerDescriptors: () =>
        new Promise<Answer>((resolve) => {
          setTimeout(() => resolve(listed), 20_000);
        }),
    };
    const found = connectedServices([], slow);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await found).toEqual({ reached: [], missed: ['Gmail'] });
  });

  it.each([
    ['does not answer', noAnswer],
    ['marks no tool as reading', answersWith(tool('search_threads'))],
  ])('says so of a service that %s', async (_label, answer) => {
    answers.set('gmail', answer);
    expect(await connectedServices([], frink)).toEqual({ reached: [], missed: ['Gmail'] });
  });
});
