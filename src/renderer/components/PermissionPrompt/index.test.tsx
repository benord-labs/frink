// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRule } from '../../../shared/lib/rule-parser';
import type { PermissionRequest } from '../../hooks/usePermissionPrompts';
import { renderWithTrpc } from '../../lib/test-utils/render-with-trpc';
import { PermissionPrompt } from './index';
import { buildFallbackRule } from './RuleStringDropdown';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  installFakeMain();
});

/** What the card asked the main process. */
const asked = vi.fn();

/** Draws a card where the main process knows one chat by name: `elsewhere`. */
function render(ui: ReactElement) {
  return renderWithTrpc(ui, async ({ path, input }) => {
    asked(path, input);
    return JSON.stringify(input) === '{"id":"elsewhere"}' ? { name: 'Voucher balance' } : null;
  });
}

function makeMoveChatRequest(): PermissionRequest {
  return {
    requestId: 'move-1',
    scope: { type: 'folder', folderId: '' },
    path: 'Acme',
    operation: 'move_chat',
    moveChatPayload: {
      targetChatId: 'c',
      targetSubChatId: 's',
      projectName: 'Acme',
      prompt: '',
      projectPath: '/proj',
      requestedWorktreePath: null,
      targetBranch: null,
    },
  };
}

function makeBashRequest(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    requestId: 'bash-1',
    scope: { type: 'bash' },
    path: 'npm test',
    operation: 'bash',
    projectPath: '/proj',
    isRemote: true,
    chatId: 'c',
    subChatId: 's',
    prompt: {
      tool: 'Bash',
      input: { command: 'npm test' },
      reason: 'no-matching-rule',
      suggestedRules: ['Bash(npm test:*)', 'Bash(npm:*)'],
    },
    ...overrides,
  };
}

function makeMcpRequest(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    requestId: 'mcp-1',
    scope: { type: 'folder', folderId: '' },
    path: '',
    operation: 'mcp_tool',
    projectPath: '/proj',
    projectName: 'frink',
    isRemote: true,
    chatId: 'c',
    subChatId: 's',
    mcpToolPayload: {
      toolName: 'mcp__shortcut-frink__stories-list',
      summary: '',
    },
    prompt: {
      tool: 'mcp__shortcut-frink__stories-list',
      input: {},
      reason: 'no-matching-rule',
      suggestedRules: ['mcp__shortcut-frink__stories-list', 'mcp__shortcut-frink__*'],
    },
    ...overrides,
  };
}

/** A card takes no press in its first half second, so each look at the clock here is a second on. */
let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
});

describe('PermissionPrompt — a card that has only just come up', () => {
  /** The card of one request, as the app shows it: a new card for each request. */
  function card(requestId: string, answers: { onApprove: () => void; onDeny: () => void }) {
    return (
      <PermissionPrompt key={requestId} request={makeBashRequest({ requestId })} {...answers} />
    );
  }

  it.each(['Allow this time', 'Deny'])('gives a double click on "%s" to one card only', (name) => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const answers = { onApprove: vi.fn(), onDeny: vi.fn() };
    const { rerender } = render(card('first', answers));
    const used = name === 'Deny' ? answers.onDeny : answers.onApprove;

    now += 2000;
    fireEvent.click(screen.getByText(name));
    expect(used.mock.calls.map(([id]) => id)).toEqual(['first']);

    rerender(card('second', answers));
    now += 200;
    fireEvent.click(screen.getByText(name));
    expect(used.mock.calls.map(([id]) => id)).toEqual(['first']);

    now += 400;
    fireEvent.click(screen.getByText(name));
    expect(used.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
  });

  it.each(['Enter', 'Escape'])('takes no answer from %s that is still held down', (key) => {
    const answers = { onApprove: vi.fn(), onDeny: vi.fn() };
    render(card('first', answers));
    fireEvent.keyDown(window, { key, repeat: true });
    expect(answers.onApprove).not.toHaveBeenCalled();
    expect(answers.onDeny).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key });
    expect(answers.onApprove.mock.calls.length + answers.onDeny.mock.calls.length).toBe(1);
  });
});

describe('PermissionPrompt — who asks', () => {
  it('names a chat that is not on screen, and opens it without answering', async () => {
    const answers = { onApprove: vi.fn(), onDeny: vi.fn() };
    render(<PermissionPrompt request={makeBashRequest({ chatId: 'elsewhere' })} {...answers} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Voucher balance' }));
    await waitFor(() =>
      expect(asked).toHaveBeenCalledWith('brief.openTarget', { chatId: 'elsewhere' }),
    );
    expect(answers.onApprove).not.toHaveBeenCalled();
    expect(answers.onDeny).not.toHaveBeenCalled();
  });

  it('names the sub-agent that asks, and nobody for an ordinary chat', () => {
    const answers = { onApprove: vi.fn(), onDeny: vi.fn() };
    const fromElsewhere = makeBashRequest({ chatId: 'elsewhere' });
    const { rerender } = render(
      <PermissionPrompt request={fromElsewhere} {...answers} subAgentTitle="Clean desk photo" />,
    );
    expect(screen.getByText('Sub-agent: Clean desk photo')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Voucher balance' })).toBeNull();

    rerender(<PermissionPrompt request={makeBashRequest()} {...answers} />);
    expect(screen.queryByText(/^Sub-agent/)).toBeNull();
  });
});

describe("PermissionPrompt — a message in the owner's name", () => {
  const letter = makeBashRequest({
    path: 'https://mail.example.com',
    operation: 'write',
    prompt: {
      tool: 'BrowserSend',
      input: {
        url: 'https://mail.example.com/inbox',
        title: 'Mail',
        button: 'Send',
        fields: [{ name: 'To', value: 'desk@example.com' }],
        messages: [{ name: 'Message Body', value: 'Hello,\n\nCould we do Friday?' }],
      },
      reason: 'no-matching-rule',
      suggestedRules: ['BrowserSend(https://mail.example.com)'],
    },
  });

  it('shows the whole text and goes only on its own button, not on Enter', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={letter} onApprove={onApprove} onDeny={vi.fn()} />);
    expect(document.body.textContent).toContain('Could we do Friday?');
    expect(document.body.textContent).toContain('desk@example.com');
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onApprove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /this time/i }));
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('leaves Enter to a chat box that is being written in', () => {
    const onApprove = vi.fn();
    render(
      <>
        <div contentEditable suppressContentEditableWarning data-testid="chat-box" />
        <PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={vi.fn()} />
      </>,
    );
    fireEvent.keyDown(screen.getByTestId('chat-box'), { key: 'Enter' });
    expect(onApprove).not.toHaveBeenCalled();
  });
});

describe('PermissionPrompt — view-switch', () => {
  it('routes move-chat to SimpleApprovalView (no prompt → 2 buttons)', () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    render(
      <PermissionPrompt request={makeMoveChatRequest()} onApprove={onApprove} onDeny={onDeny} />,
    );
    expect(screen.getByRole('button', { name: /^Approve$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Deny$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Allow this time/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /In this project/i })).toBeNull();
  });

  it('SimpleApprovalView Deny calls onDeny with requestId', () => {
    const onDeny = vi.fn();
    render(
      <PermissionPrompt request={makeMoveChatRequest()} onApprove={vi.fn()} onDeny={onDeny} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Deny$/ }));
    expect(onDeny).toHaveBeenCalledWith('move-1');
  });

  it('routes bash with prompt to FourButtonView (4 buttons)', () => {
    render(<PermissionPrompt request={makeBashRequest()} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Deny$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Allow this time/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /In this project/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /On this machine/i })).toBeTruthy();
  });
});

describe('PermissionPrompt — FourButtonView responses', () => {
  it('"Allow this time" emits no scope', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Allow this time/i }));
    expect(onApprove).toHaveBeenCalledWith('bash-1', {});
  });

  it('"In this project" emits scope=project + ruleString + ruleType', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /In this project/i }));
    expect(onApprove).toHaveBeenCalledWith('bash-1', {
      scope: 'project',
      ruleString: 'Bash(npm test:*)',
      ruleType: 'allow',
    });
  });

  it('"On this machine" emits scope=user', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /On this machine/i }));
    expect(onApprove).toHaveBeenCalledWith('bash-1', {
      scope: 'user',
      ruleString: 'Bash(npm test:*)',
      ruleType: 'allow',
    });
  });

  it('Deny calls onDeny only', () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={onDeny} />);
    fireEvent.click(screen.getByRole('button', { name: /^Deny$/ }));
    expect(onDeny).toHaveBeenCalledWith('bash-1');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('"In this project" is inert (aria-disabled, focusable) when no projectPath', () => {
    const noProjReq = makeBashRequest({ projectPath: undefined });
    render(<PermissionPrompt request={noProjReq} onApprove={vi.fn()} onDeny={vi.fn()} />);
    const allowForProject = screen.getByRole('button', { name: /In this project/i });
    // aria-disabled (not `disabled`) keeps it keyboard-focusable so the
    // explanatory tooltip is reachable; no onClick → still a no-op.
    expect((allowForProject as HTMLButtonElement).disabled).toBe(false);
    expect(allowForProject.getAttribute('aria-disabled')).toBe('true');
  });

  it('$1 in command renders verbatim (no shell-quote expansion)', () => {
    const req = makeBashRequest({ path: 'echo "$1"' });
    render(<PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByText(/echo "\$1"/)).toBeTruthy();
  });

  it('MCP "In this project" emits suggestedRules[0] as ruleString (locks persistence path)', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={makeMcpRequest()} onApprove={onApprove} onDeny={vi.fn()} />);
    expect(screen.getByRole('combobox').textContent).toBe('shortcut-frink · Stories List');
    fireEvent.click(screen.getByRole('button', { name: /In this project/i }));
    expect(onApprove).toHaveBeenCalledWith('mcp-1', {
      scope: 'project',
      ruleString: 'mcp__shortcut-frink__stories-list',
      ruleType: 'allow',
    });
  });

  it('names the plugin and action while preserving the exact persistent permission rule', () => {
    const onApprove = vi.fn();
    const rule = 'mcp__plugin_linear_linear__list_issues';
    const { container } = render(
      <PermissionPrompt
        request={makeMcpRequest({
          prompt: {
            tool: rule,
            input: { limit: 3 },
            reason: 'no-matching-rule',
            suggestedRules: [rule],
          },
        })}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByText('(Linear)')).toBeTruthy();
    expect(screen.getByText('List Issues')).toBeTruthy();
    const ruleSelector = screen.getByRole('combobox', { name: 'Permission rule' });
    expect(ruleSelector.textContent).toBe('Linear · List Issues');
    expect(ruleSelector.getAttribute('title')).toBe(rule);
    expect(ruleSelector.getAttribute('aria-description')).toBe(rule);
    fireEvent.click(ruleSelector);
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.click(screen.getByRole('option', { name: 'Linear · List Issues' }));
    expect(container.textContent ?? '').not.toContain('plugin_linear_linear');
    expect(onApprove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /In this project/i }));
    expect(onApprove).toHaveBeenCalledWith('mcp-1', {
      scope: 'project',
      ruleString: rule,
      ruleType: 'allow',
    });
  });

  it('humanizes the persistent Flow rule without changing the emitted rule value', () => {
    const onApprove = vi.fn();
    const rule = 'mcp__frink__frink_flows_patch';
    const { container } = render(
      <PermissionPrompt
        request={makeMcpRequest({
          requestId: 'flow-patch-1',
          mcpToolPayload: { toolName: rule, summary: '' },
          prompt: {
            tool: rule,
            input: { flowId: 'private-flow-id', operations: [] },
            reason: 'no-matching-rule',
            suggestedRules: [rule, 'mcp__frink__*'],
          },
        })}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByText('Flow changes')).toBeTruthy();
    expect(container.textContent ?? '').not.toContain(rule);

    const ruleSelector = screen.getByRole('combobox');
    fireEvent.click(ruleSelector);
    expect(screen.getByText('All Frink tools')).toBeTruthy();
    fireEvent.keyDown(ruleSelector, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: /In this project/i }));

    expect(onApprove).toHaveBeenCalledWith('flow-patch-1', {
      scope: 'project',
      ruleString: rule,
      ruleType: 'allow',
    });
  });

  it('MCP request renders FourButtonView (4 buttons) when prompt is present', () => {
    render(<PermissionPrompt request={makeMcpRequest()} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Deny$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Allow this time/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /In this project/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /On this machine/i })).toBeTruthy();
  });
});

describe('PermissionPrompt — DenyReasonBanner', () => {
  it('renders rule:ask banner with matched rule + tier', () => {
    const req = makeBashRequest({
      prompt: {
        tool: 'Bash',
        input: { command: 'npm test' },
        reason: 'rule:ask',
        matchedRule: 'Bash(npm:*)',
        matchedTier: 'project',
        suggestedRules: ['Bash(npm:*)'],
      },
    });
    render(<PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByText(/Asking because of rule/i)).toBeTruthy();
    expect(screen.getByText('Bash(npm:*)')).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toBe('any npm command');
    expect(screen.getByText('project')).toBeTruthy();
  });

  it('omits the persist options when the dispatcher found no rule that can express the command', () => {
    // An EMPTY suggestion list means no rule could match on replay, so offering
    // "Always allow" would promise something the matcher discards.
    const req = makeBashRequest({
      path: 'echo $HOME *',
      prompt: {
        tool: 'Bash',
        input: { command: 'echo $HOME *' },
        reason: 'no-matching-rule',
        suggestedRules: [],
      },
    });
    render(<PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Allow this time' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeTruthy();
    expect(screen.queryByText('Always allow')).toBeNull();
    expect(screen.queryByRole('button', { name: 'On this machine' })).toBeNull();
  });

  it("omits the persist options for a search a linked project's own rule asks about", () => {
    const req: PermissionRequest = {
      requestId: 'glob-1',
      scope: { type: 'folder', folderId: '' },
      path: '/linked/lib',
      operation: 'read',
      projectPath: '/proj',
      projectName: 'frink',
      chatId: 'c',
      subChatId: 's',
      prompt: {
        tool: 'Glob',
        input: { pattern: '**/*.ts', path: '/linked/lib' },
        reason: 'rule:ask',
        matchedRule: 'Glob',
        matchedTier: 'project',
        matchedProjectId: 'lib',
        matchedProjectName: 'lib',
        suggestedRules: [],
        pathLocation: 'outside',
      },
    };
    const { container } = render(
      <PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />,
    );
    expect(container.textContent).toContain(
      'Asking because of rule Glob saved on linked project lib.',
    );
    expect(screen.getByRole('button', { name: 'Allow this time' })).toBeTruthy();
    expect(screen.queryByText('Always allow')).toBeNull();
    expect(screen.queryByRole('button', { name: 'In this project' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'On this machine' })).toBeNull();
  });

  it('renders over-50-subcommands banner', () => {
    const req = makeBashRequest({
      prompt: {
        tool: 'Bash',
        input: { command: 'a; b; c' },
        reason: 'over-50-subcommands',
      },
    });
    render(<PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByText(/Compound command has too many parts/i)).toBeTruthy();
  });

  it('renders no banner for no-matching-rule', () => {
    render(<PermissionPrompt request={makeBashRequest()} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.queryByText(/Asking because of rule/i)).toBeNull();
    expect(screen.queryByText(/Compound command has too many parts/i)).toBeNull();
  });
});

describe('PermissionPrompt — keyboard shortcuts', () => {
  it('Enter triggers the primary "Allow this time" (no persistent grant) — with project', () => {
    const onApprove = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={onApprove} onDeny={vi.fn()} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onApprove).toHaveBeenCalledWith('bash-1', {});
  });

  it('Enter triggers "Allow this time" regardless of project context', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeBashRequest({ projectPath: undefined })}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onApprove).toHaveBeenCalledWith('bash-1', {});
  });

  it('Escape triggers Deny', () => {
    const onDeny = vi.fn();
    render(<PermissionPrompt request={makeBashRequest()} onApprove={vi.fn()} onDeny={onDeny} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDeny).toHaveBeenCalledWith('bash-1');
  });
});

function makeFileOpRequest(
  tool: 'Read' | 'Edit' | 'Write' | 'Delete' | 'MultiEdit' | 'NotebookEdit',
  pathLocation: 'in-current-project' | 'outside',
  overrides: Partial<PermissionRequest> = {},
): PermissionRequest {
  const operation = tool === 'Read' ? 'read' : tool === 'Delete' ? 'delete' : 'write';
  return {
    requestId: `${tool.toLowerCase()}-1`,
    scope: { type: 'folder', folderId: 'frink' },
    path: '/proj/src/data/changelog.ts',
    operation,
    projectPath: '/proj',
    projectName: 'frink',
    isRemote: true,
    chatId: 'c',
    subChatId: 's',
    prompt: {
      tool,
      input: { file_path: '/proj/src/data/changelog.ts' },
      reason: 'no-matching-rule',
      pathLocation,
      suggestedRules: pathLocation === 'in-current-project' ? [tool] : [],
    },
    ...overrides,
  };
}

describe('PermissionPrompt — file-op flow (ticket 15)', () => {
  it('in-project Read: shows 3 buttons (Deny / Allow this time / Allow Read for {project}), no machine button, no dropdown', () => {
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'in-current-project')}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /^Deny$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Allow this time/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Allow Read for frink/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /On this machine/i })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('in-project Edit: "Allow Edit for {project}" emits scope=project + ruleString=Edit (tool-wide)', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Edit', 'in-current-project')}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Allow Edit for frink/i }));
    expect(onApprove).toHaveBeenCalledWith('edit-1', {
      scope: 'project',
      ruleString: 'Edit',
      ruleType: 'allow',
    });
  });

  it('outside path: persistent button is hidden entirely; Allow this time still works', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'outside')}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /Allow Read for/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Allow this time/i }));
    expect(onApprove).toHaveBeenCalledWith('read-1', {});
  });

  it('no project context: persistent button is hidden entirely', () => {
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'in-current-project', {
          projectPath: undefined,
          projectName: undefined,
        })}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /Allow Read/i })).toBeNull();
  });

  it('header copy: in-project shows "Allow read in {project}?"', () => {
    const { container } = render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'in-current-project')}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    const titleText = container.textContent ?? '';
    expect(titleText).toContain('Allow read in');
    expect(titleText).toContain('frink');
  });

  it('header copy: outside path shows "Allow {tool} for an external path?"', () => {
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'outside')}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );
    expect(screen.getByText(/for an external path/i)).toBeTruthy();
  });

  it('Enter key on in-project file op triggers the persistent button', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Write', 'in-current-project')}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onApprove).toHaveBeenCalledWith('write-1', {
      scope: 'project',
      ruleString: 'Write',
      ruleType: 'allow',
    });
  });

  it('Enter key on outside file op falls back to Allow this time (no machine option)', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFileOpRequest('Read', 'outside')}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onApprove).toHaveBeenCalledWith('read-1', {});
  });

  it('all 6 PATH_TOOLS produce a tool-wide button label and emit the tool-name verbatim', () => {
    const tools = ['Read', 'Edit', 'Write', 'Delete', 'MultiEdit', 'NotebookEdit'] as const;
    for (const tool of tools) {
      const onApprove = vi.fn();
      const { unmount } = render(
        <PermissionPrompt
          request={makeFileOpRequest(tool, 'in-current-project')}
          onApprove={onApprove}
          onDeny={vi.fn()}
        />,
      );
      const btn = screen.getByRole('button', { name: new RegExp(`Allow ${tool} for frink`, 'i') });
      fireEvent.click(btn);
      expect(onApprove).toHaveBeenCalledWith(`${tool.toLowerCase()}-1`, {
        scope: 'project',
        ruleString: tool,
        ruleType: 'allow',
      });
      unmount();
    }
  });
});

describe('buildFallbackRule', () => {
  it('escapes parens so parseRule accepts the rule', () => {
    const rule = buildFallbackRule('Bash', 'node -e "console.log(1)"');
    expect(rule).toBe('Bash(node -e "console.log\\(1\\)":*)');
    const parsed = parseRule(rule);
    expect('error' in parsed).toBe(false);
  });

  it('produces a clean Bash rule when no parens', () => {
    const rule = buildFallbackRule('Bash', 'npm test');
    expect(rule).toBe('Bash(npm test:*)');
    const parsed = parseRule(rule);
    expect('error' in parsed).toBe(false);
  });

  it('produces a clean Edit rule for path-based tools', () => {
    const rule = buildFallbackRule('Edit', '/proj/src/foo.ts');
    expect(rule).toBe('Edit(/proj/src/foo.ts)');
    const parsed = parseRule(rule);
    expect('error' in parsed).toBe(false);
  });

  it('collapses a multi-line heredoc to its first line (never embeds the body)', () => {
    // `bash <<EOF` has its base suppressed by BARE_SHELL_PREFIXES, so the prompt
    // falls back here — it must NOT persist the whole body as a dead rule.
    const rule = buildFallbackRule('Bash', 'bash <<EOF\nrm -rf /\nEOF');
    expect(rule).toBe('Bash(bash <<EOF:*)');
    const parsed = parseRule(rule);
    expect('error' in parsed).toBe(false);
  });
});

const FLOW_CONSENT_PAYLOAD = {
  flowId: 'flow-abc',
  flowName: 'Nightly digest',
  summary: { nodeCount: 3, blockTypes: ['manual_trigger', 'agent'], unsandboxedBlockTypes: [] },
  allowOnce: true,
};

function makeFlowConsentRequest(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    requestId: 'flow-1',
    scope: { type: 'folder', folderId: '' },
    path: 'flow-abc',
    operation: 'flow_consent',
    isRemote: true,
    chatId: 'c',
    subChatId: 's',
    flowConsent: FLOW_CONSENT_PAYLOAD,
    ...overrides,
  };
}

describe('PermissionPrompt — per-flow agent-run consent', () => {
  it('routes a flow-consent request to the consent card', () => {
    render(
      <PermissionPrompt request={makeFlowConsentRequest()} onApprove={vi.fn()} onDeny={vi.fn()} />,
    );

    expect(screen.getByText(/Let this chat's agent run "Nightly digest"\?/)).toBeTruthy();
  });

  it('prefers the consent card even when a v2 prompt payload rides along', () => {
    // Routing order matters: falling through to FourButtonView would offer
    // rule scopes that mean nothing for a per-flow grant.
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest({
          prompt: {
            tool: 'mcp__frink__frink_flows_run',
            input: {},
            reason: 'no-matching-rule',
            suggestedRules: [],
          },
        })}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Always allow this Flow' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Always allow$/ })).toBeNull();
  });

  it('emits a flow grant, not a permission-rule scope, for "Always allow this Flow"', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest()}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Always allow this Flow' }));

    expect(onApprove).toHaveBeenCalledWith('flow-1', { flowGrant: true });
  });

  it('emits a bare approval for a one-call allow so nothing is persisted', () => {
    const onApprove = vi.fn();
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest()}
        onApprove={onApprove}
        onDeny={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));

    expect(onApprove).toHaveBeenCalledWith('flow-1');
  });

  it('hides the one-call button under Auto, where it could never be honoured', () => {
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest({
          flowConsent: { ...FLOW_CONSENT_PAYLOAD, allowOnce: false },
        })}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Always allow this Flow' })).toBeTruthy();
  });

  it('states the batch size, so "once" cannot read as a single run', () => {
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest({
          flowConsent: {
            ...FLOW_CONSENT_PAYLOAD,
            summary: {
              nodeCount: 3,
              blockTypes: ['agent'],
              unsandboxedBlockTypes: [],
              batch: { stageCount: 4, pendingRunCount: 120 },
            },
          },
        })}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByText(/120 runs across 4 stages/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run this batch once' })).toBeTruthy();
  });

  it('warns when the flow will execute commands on this machine', () => {
    render(
      <PermissionPrompt
        request={makeFlowConsentRequest({
          flowConsent: {
            ...FLOW_CONSENT_PAYLOAD,
            summary: {
              nodeCount: 2,
              blockTypes: ['manual_trigger', 'run_command'],
              unsandboxedBlockTypes: ['run_command'],
            },
          },
        })}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByText(/Runs commands on this machine \(run_command\)/)).toBeTruthy();
  });

  it('denies without granting anything', () => {
    const onDeny = vi.fn();
    render(
      <PermissionPrompt request={makeFlowConsentRequest()} onApprove={vi.fn()} onDeny={onDeny} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));

    expect(onDeny).toHaveBeenCalledWith('flow-1');
  });
});

describe('PermissionPrompt — redirect banner', () => {
  it('says why a command whose output goes outside the project asks', () => {
    const req = makeBashRequest({
      prompt: {
        tool: 'Bash',
        input: { command: 'echo x >> ~/.zshrc' },
        reason: 'redirect-outside-project',
      },
    });
    render(<PermissionPrompt request={req} onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByText(/output stays inside this project/i)).toBeTruthy();
  });
});
