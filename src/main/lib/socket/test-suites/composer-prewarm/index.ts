import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { ChatMode } from '../../../../../shared/types/chat-mode';
import { getChatById } from '../../../db/repos/chats';
import { readSubChatRow } from '../../../db/repos/sub-chats';
import { buildFrinkSystemPromptAppend } from '../../../frink-system-prompt';
import { getMultiProjectContext } from '../../../multi-project-prompt';
import { getSession } from '../../claude-session-registry';
import { prewarmClaudeSession } from '../../execution/claude-session/prewarm';
import { answeringCli, replies } from '../claude-warm-session';
import { mockQuery } from '../claude-query-fake';

type Send = (message: string, overrides?: { sessionId?: string }) => Promise<void>;
type ComposerFixture = {
  payload: () => { chatId: string; subChatId: string; projectId?: string };
  /** Shapes the chat and its sub-chat as `chats.create` inserts them from the composer. */
  createdByComposer: () => void;
  sessionLines: (kind: string) => string[];
};

/** Keeps the CLI's MCP server connecting until the CLI is closed, which fails the pending status
 * read as the SDK's does. */
function mcpConnectingUntilClosed(warm: ReturnType<typeof mockQuery>): void {
  const closeCli = warm.close.getMockImplementation();
  warm.mcpServerStatus.mockResolvedValueOnce([{ name: 'linear', status: 'pending' }]);
  warm.mcpServerStatus.mockReturnValueOnce(
    new Promise((_, reject) => {
      warm.close.mockImplementation(() => {
        closeCli?.();
        reject(new Error('Query closed'));
      });
    }),
  );
}

/** Registers the cases proving a new chat's composer starts the CLI its creating send claims. */
export function registerComposerPrewarmTests(
  claudeQueryMock: ReturnType<typeof vi.fn>,
  send: Send,
  fixture: ComposerFixture,
): void {
  const { sessionLines } = fixture;
  /** Asks as a composer does, before `chats.create` has inserted its chat and sub-chat. */
  const composerPrewarm = (mode: ChatMode = 'agent', chatId = fixture.payload().chatId) => {
    const { subChatId, projectId = null } = fixture.payload();
    vi.mocked(readSubChatRow).mockReturnValueOnce(undefined);
    const newChat = { projectId, accountId: 'acc-1' };
    return prewarmClaudeSession({ chatId, subChatId, mode, newChat });
  };
  const subChatSession = () => getSession(fixture.payload().subChatId);
  const spawnedMode = (call: number) =>
    // SAFETY: every spawn is called with the SDK's query input, whose options carry this mode.
    (claudeQueryMock.mock.calls[call]?.[0] as { options: { permissionMode?: string } }).options
      .permissionMode;

  it('a new chat’s composer pre-warm serves the send that creates the chat: one CLI', async () => {
    fixture.createdByComposer();
    // As in the app, the chat's folder, worktree and branch reach the system prompt the key digests.
    vi.mocked(getMultiProjectContext).mockImplementation(async (current) => ({
      promptPrefix: JSON.stringify(current ?? null),
      dynamicChatMcpUrl: null,
    }));
    vi.mocked(buildFrinkSystemPromptAppend).mockImplementation(async (inputs) =>
      JSON.stringify(inputs),
    );
    mockQuery(claudeQueryMock, answeringCli());

    expect(await composerPrewarm()).toBe('spawned');
    await send('first', { sessionId: undefined });

    expect(claudeQueryMock).toHaveBeenCalledOnce();
    expect(sessionLines('claim')).toEqual(['hit prewarm']);
    expect(replies()).toEqual(['reply 1']);
  });

  it('a CLI pre-warmed for another chat id is never claimed: it retires and the send spawns', async () => {
    fixture.createdByComposer();
    const warm = mockQuery(claudeQueryMock, answeringCli());
    mockQuery(claudeQueryMock, answeringCli());

    await composerPrewarm('agent', 'chat-minted-elsewhere');
    await send('first', { sessionId: undefined });

    expect(sessionLines('claim')).toEqual(['miss:key-mismatch:chat prewarm']);
    expect(warm.close).toHaveBeenCalledOnce();
    expect(claudeQueryMock).toHaveBeenCalledTimes(2);
  });

  it('a composer asking again keeps its CLI while nothing changed, else warms one for what it carries', async () => {
    const [first, second] = [0, 1].map(() => mockQuery(claudeQueryMock, answeringCli()));

    await composerPrewarm();
    expect(await composerPrewarm()).toBe('skipped:session');
    expect(await composerPrewarm('plan')).toBe('spawned');

    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).not.toHaveBeenCalled();
    expect(spawnedMode(1)).toBe('plan');
    expect(sessionLines('retire')).toEqual(['reason=composer-changed prewarm']);
    expect(subChatSession()?.retained?.prewarm).toBe(true);
  });

  it('a composer asking while its CLI still waits on MCP servers replaces it with what it carries', async () => {
    // The queued request reads the composer's ids again when it runs.
    vi.mocked(readSubChatRow).mockReturnValue(undefined);
    const warm = mockQuery(claudeQueryMock, answeringCli());
    mockQuery(claudeQueryMock, answeringCli());
    mcpConnectingUntilClosed(warm);

    const warming = composerPrewarm();
    await vi.waitFor(() => expect(warm.mcpServerStatus).toHaveBeenCalledTimes(2));
    expect(await composerPrewarm('plan')).toBe('skipped:in-flight');
    expect(warm.close).toHaveBeenCalledOnce();

    expect(await warming).toBe('spawned');
    expect(claudeQueryMock).toHaveBeenCalledTimes(2);
    expect(spawnedMode(1)).toBe('plan');
    expect(subChatSession()?.retained?.prewarm).toBe(true);
  });

  it('a composer left while its MCP servers connect hands the app’s one pre-warm to the next chat', async () => {
    const other = randomUUID();
    const warm = mockQuery(claudeQueryMock, answeringCli());
    mockQuery(claudeQueryMock, answeringCli());
    mcpConnectingUntilClosed(warm);

    const warming = composerPrewarm();
    await vi.waitFor(() => expect(warm.mcpServerStatus).toHaveBeenCalledTimes(2));
    const { chatId } = fixture.payload();
    expect(await prewarmClaudeSession({ chatId, subChatId: other })).toBe('skipped:in-flight');
    expect(warm.close).toHaveBeenCalledOnce();

    expect(await warming).toBe('spawned');
    expect(sessionLines('retire')).toEqual(['reason=composer-left prewarm']);
    expect(getSession(other)?.retained?.prewarm).toBe(true);
  });

  it.each([
    // SAFETY: the composer check reads only whether a chat row exists.
    ['taken', () => vi.mocked(getChatById).mockResolvedValueOnce({ id: 'created' } as never)],
    ['failed', () => vi.mocked(getChatById).mockRejectedValueOnce(new Error('database is locked'))],
  ])('skips a composer whose ids it cannot warm: %s', async (reason, arrange) => {
    arrange();

    expect(await composerPrewarm()).toBe(`skipped:${reason}`);
    expect(claudeQueryMock).not.toHaveBeenCalled();
  });
}
