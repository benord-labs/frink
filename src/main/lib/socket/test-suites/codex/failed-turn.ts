import { expect, it, vi } from 'vitest';
import type { ExecutorPermissionHarness } from '../executor-codex-permissions';

type CodexFailedTurnHarness = Pick<
  ExecutorPermissionHarness,
  | 'basePayload'
  | 'codexCredential'
  | 'getDefaultClaudeCodeToken'
  | 'handleRemoteExecute'
  | 'parkFlowTaskOnClaudeInterruption'
  | 'runCodexAgent'
  | 'socketClient'
>;

const CODEX_401 = 'Codex app-server returned 401 Unauthorized — invalid credentials';
const CLOSED = 'codex app-server connection closed';

/** Registers the cases proving a Codex turn that fails parks its task and is saved as failed. */
export function registerCodexFailedTurnTests({
  basePayload,
  codexCredential,
  getDefaultClaudeCodeToken,
  handleRemoteExecute,
  parkFlowTaskOnClaudeInterruption,
  runCodexAgent,
  socketClient,
}: CodexFailedTurnHarness): void {
  // Codex signals CLI/API failure with an `error` chunk then a finish: a failed turn otherwise
  // settles as complete with the flow task `running`.
  it('parks a Codex turn that ended on an error chunk, and saves its reply as failed', async () => {
    vi.mocked(getDefaultClaudeCodeToken).mockResolvedValueOnce(codexCredential);
    vi.mocked(runCodexAgent).mockImplementationOnce(async function* () {
      yield { type: 'error', errorText: CODEX_401 };
      yield { type: 'finish', messageMetadata: { sessionId: 'sess-codex-401' } };
    });

    await handleRemoteExecute({ ...basePayload, message: 'codex turn with a revoked key' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(parkFlowTaskOnClaudeInterruption).toHaveBeenCalledWith(basePayload.subChatId, {
      kind: 'api-error',
      status: null,
      message: CODEX_401,
    });
    expect(vi.mocked(socketClient.sendExecuteCompleteDirect).mock.calls.at(-1)?.[0]).toMatchObject({
      metadata: { sessionId: 'sess-codex-401', resultSubtype: 'error' },
    });
  });

  // It streams a little, then the transport dies: Codex's own catch swallows the error.
  it('parks a Codex turn that threw, and saves what it had said as cut off', async () => {
    vi.mocked(getDefaultClaudeCodeToken).mockResolvedValueOnce(codexCredential);
    vi.mocked(runCodexAgent).mockImplementationOnce(async function* () {
      yield { type: 'text-delta', id: 'codex-1', delta: 'Starting…' };
      throw new Error(CLOSED);
    });

    await handleRemoteExecute({ ...basePayload, message: 'codex turn that dies' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(parkFlowTaskOnClaudeInterruption).toHaveBeenCalledWith(basePayload.subChatId, {
      kind: 'api-error',
      status: null,
      message: CLOSED,
    });
    expect(socketClient.sendErrorDirect).toHaveBeenCalledWith(
      expect.objectContaining({ error: CLOSED }),
      expect.objectContaining({
        finalParts: [expect.objectContaining({ text: 'Starting…' })],
        metadata: { resultSubtype: 'error' },
      }),
    );
  });
}
