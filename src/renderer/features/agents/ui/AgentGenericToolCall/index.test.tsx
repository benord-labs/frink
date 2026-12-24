// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getDefaultStore } from 'jotai';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
} from '../../../../lib/stores/active-transport-registry';

import { cardReveal, revealedCardAtom } from '../../../../lib/agent-chat/agents/reveal-card';
import { AgentGenericToolCall, firstSubtitle, humanizeToolName } from './index';

type CommandOutputInput = { subChatId: string; commandId: string };
const commandOutputQuery = vi.fn((_input: CommandOutputInput) => ({
  data: { runningForMs: 12_000, text: 'Watching src/\nBuilt in 9s' },
}));
vi.mock('../../../../lib/trpc', () => ({
  trpc: {
    socket: {
      getCommandOutput: { useQuery: (input: CommandOutputInput) => commandOutputQuery(input) },
      stopBackgroundTask: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      sendStop: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
  },
}));

describe('humanizeToolName', () => {
  it('reads machine tool names as prose', () => {
    expect(humanizeToolName('SubagentStarted')).toBe('Subagent started');
    expect(humanizeToolName('ImageGeneration')).toBe('Image generation');
    expect(humanizeToolName('codex_imageGeneration')).toBe('Codex image generation');
    expect(humanizeToolName('Sleep')).toBe('Sleep');
  });

  it('returns the original name when there is nothing to split', () => {
    expect(humanizeToolName('')).toBe('');
  });
});

describe('firstSubtitle', () => {
  it('picks the first stringy label the input carries, in preference order', () => {
    expect(firstSubtitle({ prompt: 'a prompt', path: '/x' })).toBe('a prompt');
    expect(firstSubtitle({ path: '/x' })).toBe('/x');
  });

  it('ignores non-string and empty values rather than rendering junk', () => {
    expect(firstSubtitle({ description: '', durationMs: 1000 })).toBeUndefined();
    expect(firstSubtitle(undefined)).toBeUndefined();
  });

  it('truncates a long label so it cannot blow out the card', () => {
    const subtitle = firstSubtitle({ prompt: 'x'.repeat(200) });
    expect(subtitle).toHaveLength(60);
    expect(subtitle?.endsWith('...')).toBe(true);
  });
});

describe('AgentGenericToolCall', () => {
  // The regression this component exists for: an unmapped tool used to render as an inert grey text
  // line, so a running job and a finished one looked identical. Asserted with a synthetic non-codex
  // tool name because the hole is provider-agnostic — Claude tools fall through it too.
  it('presents a running tool differently from a settled one', () => {
    // The whole regression: the old fallback was one static markup for every state, so a running job
    // and a finished one were indistinguishable. Asserted as markup inequality rather than against a
    // specific class, so a restyle of the pending treatment does not silently void the guarantee.
    const pending = render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{ type: 'tool-SomeUnmappedTool', state: 'input-available' }}
        chatStatus="streaming"
      />,
    );
    const pendingMarkup = pending.container.innerHTML;
    expect(screen.getByText('Some unmapped tool')).toBeDefined();
    pending.unmount();

    const settled = render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{ type: 'tool-SomeUnmappedTool', state: 'output-available', output: { ok: true } }}
        chatStatus="ready"
      />,
    );
    expect(screen.getByText('Some unmapped tool')).toBeDefined();
    expect(settled.container.innerHTML).not.toBe(pendingMarkup);
  });

  it('keeps a settled part pending while its background task still runs', () => {
    // A Workflow launch resolves its part immediately; main's agent record says it is still running.
    getDefaultStore().set(agentChatIndexAtom, new Map([['sub-1', 'chat-1']]));
    getDefaultStore().set(agentActivityAtomFamily('sub-1'), [
      {
        id: 'wf-1',
        toolCallId: 'tool-running-task',
        depth: 0,
        kind: 'workflow',
        status: 'running',
        title: 'review',
        startedAt: 1,
        lastActivityAt: 1,
        tool: null,
      },
    ]);
    const settledPart = { type: 'tool-Workflow', state: 'output-available', output: {} } as const;
    const idle = render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{ ...settledPart, toolCallId: 'tool-done' }}
        chatStatus="ready"
      />,
    );
    const idleMarkup = idle.container.innerHTML;
    idle.unmount();
    const running = render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{ ...settledPart, toolCallId: 'tool-running-task' }}
        chatStatus="ready"
      />,
    );
    expect(running.container.innerHTML).not.toBe(idleMarkup);
  });

  it('opens a watch left running to its live output, but not for a request to its fork', () => {
    getDefaultStore().set(revealedCardAtom, cardReveal('tool-watch', 'fork'));
    getDefaultStore().set(agentChatIndexAtom, new Map([['sub-1', 'chat-1']]));
    getDefaultStore().set(agentActivityAtomFamily('sub-1'), [
      {
        id: 'w1',
        toolCallId: 'tool-watch',
        depth: 0,
        kind: 'watcher',
        status: 'running',
        title: 'Watch the build',
        startedAt: 1,
        lastActivityAt: 1,
        tool: null,
      },
    ]);
    render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{ type: 'tool-Monitor', state: 'output-available', toolCallId: 'tool-watch' }}
        chatStatus="ready"
      />,
    );
    expect(commandOutputQuery).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(commandOutputQuery).toHaveBeenCalledWith({ subChatId: 'sub-1', commandId: 'w1' });
    expect(screen.getByText(/Built in 9s/)).toBeDefined();
  });

  it('shows the failure reason when the tool errored', () => {
    // AgentToolCall does not render its isError prop, so an error that only sets state would be
    // invisible — the same written-but-never-read trap that hid failed codex subagent jobs.
    render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{
          type: 'tool-ImageGeneration',
          state: 'output-error',
          errorText: 'content policy',
          input: { prompt: 'a cat' },
        }}
        chatStatus="ready"
      />,
    );
    expect(screen.getByText('content policy')).toBeDefined();
    expect(screen.queryByText('a cat')).toBeNull();
  });

  it('surfaces the tool input as the card subtitle', () => {
    render(
      <AgentGenericToolCall
        subChatId="sub-1"
        part={{
          type: 'tool-SubagentStarted',
          state: 'output-available',
          input: { path: '.codex/agents/design.md' },
        }}
        chatStatus="ready"
      />,
    );
    expect(screen.getByText('Subagent started')).toBeDefined();
    expect(screen.getByText('.codex/agents/design.md')).toBeDefined();
  });
});
