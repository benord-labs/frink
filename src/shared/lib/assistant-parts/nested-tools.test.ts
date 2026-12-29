import { describe, expect, it } from 'vitest';
import { buildNestedToolsMap } from './nested-tools';

type Part = { type: string; toolCallId?: string; state?: string };

/** Decides whether a subagent's steps show under its card or flat in the main thread. */
describe('buildNestedToolsMap', () => {
  const agent = (id: string, type = 'tool-Agent'): Part => ({
    type,
    toolCallId: id,
    state: 'input-available',
  });
  const child = (id: string, type = 'tool-Bash'): Part => ({
    type,
    toolCallId: id,
    state: 'output-available',
  });
  const ids = (parts: Part[] | undefined) => parts?.map((p) => p.toolCallId);

  it('groups an Agent subagent’s children under it', () => {
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      agent('a'),
      child('a:1'),
      child('a:2'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:1', 'a:2']);
    expect(nestedToolIds.has('a:1')).toBe(true);
    expect(nestedToolIds.has('a:2')).toBe(true);
  });

  it('also groups under the legacy Task tool (cursor/executor path)', () => {
    const { nestedToolsMap } = buildNestedToolsMap([agent('t', 'tool-Task'), child('t:1')]);
    expect(ids(nestedToolsMap.get('t'))).toEqual(['t:1']);
  });

  it('keeps parallel subagents’ children in separate buckets', () => {
    const { nestedToolsMap } = buildNestedToolsMap([
      agent('a'),
      agent('b'),
      child('a:1'),
      child('b:1'),
      child('a:2'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:1', 'a:2']);
    expect(ids(nestedToolsMap.get('b'))).toEqual(['b:1']);
  });

  it('handles mixed Agent + Task parents in one message', () => {
    const { nestedToolsMap } = buildNestedToolsMap([
      agent('a', 'tool-Agent'),
      agent('t', 'tool-Task'),
      child('a:1'),
      child('t:1'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:1']);
    expect(ids(nestedToolsMap.get('t'))).toEqual(['t:1']);
  });

  it('attributes grandchildren (a:b:c) to the top-level parent a', () => {
    const { nestedToolsMap } = buildNestedToolsMap([agent('a'), agent('a:b'), child('a:b:c')]);
    // Sub-agent row + its grandchild both flatten under the top agent.
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:b', 'a:b:c']);
    expect(nestedToolsMap.get('a:b')).toBeUndefined();
  });

  it('does NOT nest a colon-id tool whose prefix is not a subagent parent', () => {
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      child('foo:bar', 'tool-Bash'),
      child('ghost:1'),
    ]);
    expect(nestedToolsMap.size).toBe(0);
    expect(nestedToolIds.size).toBe(0);
  });

  it('groups a subagent’s narration (thoughts, prose) alongside its tool calls', () => {
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      agent('a'),
      child('a:1'),
      child('a:think', 'tool-Thinking'),
      child('a:say', 'tool-SubagentText'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:1', 'a:think', 'a:say']);
    // Nested ids are what renderPart uses to keep these out of the main timeline.
    expect(nestedToolIds.has('a:think')).toBe(true);
    expect(nestedToolIds.has('a:say')).toBe(true);
  });

  it('nests a sub-subagent that names only its immediate parent (b:c under a)', () => {
    // A mid-turn sub-Task keys its children `b:c` while its own part is `a:b`. Without the
    // last-segment lookup the child escapes to the timeline — and prose escapes as a bare label.
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      agent('a'),
      agent('a:b'),
      child('b:c'),
      child('b:say', 'tool-SubagentText'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:b', 'b:c', 'b:say']);
    expect(nestedToolIds.has('b:say')).toBe(true);
  });

  it('walks a 4-level chain all the way to the card that renders it', () => {
    // Task a → sub-Task a:b → sub-sub-Task b:e → its child e:f. A single hop would stop at "b",
    // which no card reads, so the part would be hidden from the timeline AND rendered nowhere.
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      agent('a'),
      agent('a:b'),
      agent('b:e'),
      child('e:f'),
      child('e:say', 'tool-SubagentText'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:b', 'b:e', 'e:f', 'e:say']);
    expect(nestedToolIds.has('e:say')).toBe(true);
  });

  it('leaves an unresolvable nested part visible rather than hiding it into no card', () => {
    const { nestedToolsMap, nestedToolIds } = buildNestedToolsMap([
      agent('a'),
      child('ghost:1', 'tool-SubagentText'),
    ]);
    expect(nestedToolsMap.size).toBe(0);
    expect(nestedToolIds.has('ghost:1')).toBe(false);
  });

  it('keeps parallel subagents’ narration in their OWN cards', () => {
    // Frink's multi-agent core: two agents narrating at once must not pool into one card.
    const { nestedToolsMap } = buildNestedToolsMap([
      agent('a'),
      agent('b'),
      child('a:say', 'tool-SubagentText'),
      child('b:say', 'tool-SubagentText'),
      child('a:think', 'tool-Thinking'),
    ]);
    expect(ids(nestedToolsMap.get('a'))).toEqual(['a:say', 'a:think']);
    expect(ids(nestedToolsMap.get('b'))).toEqual(['b:say']);
  });

  it('leaves a part visible whose parents only lead to each other', () => {
    const parts = [agent('a:b'), agent('b:a'), child('a:1')];
    expect(buildNestedToolsMap(parts).nestedToolIds.size).toBe(0);
  });

  it('ignores a subagent parent that has no toolCallId', () => {
    const { nestedToolsMap } = buildNestedToolsMap([
      { type: 'tool-Agent', state: 'input-available' },
      child('ghost:1'),
    ]);
    expect(nestedToolsMap.size).toBe(0);
  });
});
