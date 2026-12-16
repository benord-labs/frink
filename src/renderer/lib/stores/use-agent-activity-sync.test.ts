// @vitest-environment happy-dom
import { createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import type {
  AgentActivity,
  AgentActivityPayload,
} from '../../../shared/types/wake-hold/agent-activity';

vi.hoisted(() =>
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  }),
);

const { agentActivityAtomFamily } = await import('./active-transport-registry');
const { agentChatIndexAtom, forgetChatAgents, syncAgentActivity } =
  await import('./use-agent-activity-sync');

const row = (id: string): AgentActivity => ({
  id,
  depth: 0,
  kind: 'agent',
  status: 'running',
  title: id,
  startedAt: 1,
  lastActivityAt: 1,
  tool: null,
});

const list = (subChatId: string, rev: number, ids: string[]): AgentActivityPayload => ({
  subChatId,
  chatId: `chat-${subChatId}`,
  rev,
  agents: ids.map(row),
});

type Malformed = { subChatId: string; agents: AgentActivity[] } | null;
type Listener = (data: AgentActivityPayload | Malformed) => void;
type Bridge = { emit: Listener };

function stubBridge(): Bridge {
  let listener: Listener = () => undefined;
  Object.assign(window, {
    desktopApi: {
      on: (_channel: string, fn: Listener) => {
        listener = fn;
        return () => undefined;
      },
    },
  });
  return { emit: (data) => listener(data) };
}

const ids = (store: ReturnType<typeof createStore>, subChatId: string) =>
  store.get(agentActivityAtomFamily(subChatId))?.map((entry) => entry.id);

describe('agent activity sync', () => {
  it('never lets an older boot list replace a newer push, and seeds what nothing pushed', async () => {
    const bridge = stubBridge();
    let answer: (lists: AgentActivityPayload[]) => void = () => undefined;
    const pending = new Promise<AgentActivityPayload[]>((resolve) => {
      answer = resolve;
    });
    const store = createStore();
    const stop = syncAgentActivity(store, () => pending);

    bridge.emit(list('a', 5, ['fresh']));
    answer([list('a', 4, ['stale']), list('b', 1, ['seeded'])]);
    await pending;
    await Promise.resolve();

    expect(ids(store, 'a')).toEqual(['fresh']);
    expect(ids(store, 'b')).toEqual(['seeded']);
    bridge.emit(list('a', 3, ['older push']));
    expect(ids(store, 'a')).toEqual(['fresh']);
    expect(store.get(agentChatIndexAtom).get('a')).toBe('chat-a');
    stop();

    forgetChatAgents(store, 'chat-a');
    expect(store.get(agentChatIndexAtom).has('a')).toBe(false);
    expect(store.get(agentChatIndexAtom).get('b')).toBe('chat-b');
  });

  it('ignores a malformed frame', async () => {
    const bridge = stubBridge();
    const store = createStore();
    const stop = syncAgentActivity(store, async () => []);
    bridge.emit({ subChatId: 'a', agents: [row('no rev')] });
    bridge.emit(null);
    expect(store.get(agentActivityAtomFamily('a'))).toBeNull();
    bridge.emit(list('a', 1, ['ok']));
    expect(ids(store, 'a')).toEqual(['ok']);
    stop();
  });
});
