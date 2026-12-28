import { describe, expect, it } from 'vitest';
import type { AgentRuntime } from '../../../shared/lib/ai-providers';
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

  it('offers ask_agent to a chat that has another provider to ask', () => {
    const offered = (runtime?: AgentRuntime) =>
      getRuntimeBaseTools(true, runtime).some((tool) => tool.name === 'ask_agent');
    expect(offered('claude')).toBe(true);
    expect(offered()).toBe(true);
    expect(offered('codex')).toBe(false);
  });
});
