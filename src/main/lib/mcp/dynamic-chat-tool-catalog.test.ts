import { describe, expect, it } from 'vitest';
import { getRuntimeBaseTools } from './dynamic-chat-tool-catalog';

function hasTaskSignal(taskSignalEnabled: boolean): boolean {
  return getRuntimeBaseTools(taskSignalEnabled).some((tool) => tool.name === 'frink_task_signal');
}

describe('getRuntimeBaseTools', () => {
  it('offers frink_task_signal only while a live task expects a lifecycle signal', () => {
    expect(hasTaskSignal(true)).toBe(true);
    expect(hasTaskSignal(false)).toBe(false);
  });

  it('offers frink_request_secret to every turn, task or not', () => {
    for (const enabled of [true, false]) {
      const names = getRuntimeBaseTools(enabled).map((tool) => tool.name);
      expect(names).toContain('frink_request_secret');
    }
  });

  it('gives a sub-agent no way to start others, move away or ask for a secret', () => {
    const offered = (forSubAgent: boolean) =>
      getRuntimeBaseTools(true, forSubAgent).map(({ name }) => name);
    const kept = offered(true);
    expect(kept).toEqual(expect.arrayContaining(['searchProjects', 'frink_navigation_context']));
    expect(offered(false).filter((name) => !kept.includes(name))).toEqual([
      'frink_request_secret',
      'list_agents',
      'ask_agent',
      'check_agent',
      'stop_agent',
      'list_chats',
      'requestSwitchProject',
    ]);
  });
});
