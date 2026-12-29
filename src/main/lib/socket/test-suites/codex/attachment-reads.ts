import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { ExecutorPermissionHarness } from '../executor-codex-permissions';

type CodexAttachmentHarness = Pick<
  ExecutorPermissionHarness,
  | 'basePayload'
  | 'codexCredential'
  | 'getDefaultClaudeCodeToken'
  | 'handleRemoteExecute'
  | 'runCodexAgent'
  | 'socketClient'
>;

/** Registers the cases proving that Codex gets what is attached to a message. */
export function registerCodexAttachmentReadTests({
  basePayload,
  codexCredential,
  getDefaultClaudeCodeToken,
  handleRemoteExecute,
  runCodexAgent,
  socketClient,
}: CodexAttachmentHarness): void {
  it("hands a Codex shell read the chat's own session folder, so attachments need no card", async () => {
    const { checkPermission } = await import('../../../permissions/v2/check');
    vi.mocked(getDefaultClaudeCodeToken).mockResolvedValueOnce(codexCredential);
    vi.mocked(checkPermission).mockResolvedValueOnce({ decision: 'allow' });
    const session = `/mock/userData/claude-sessions/${basePayload.subChatId}`;
    const command = `cat '${session}/pasted/ab12cd34-notes.txt'`;
    let approval: unknown;
    vi.mocked(runCodexAgent).mockImplementationOnce(async function* (options) {
      approval = await options.checkApproval({ toolName: 'Bash', input: { command } });
      yield { type: 'finish' };
    });

    await handleRemoteExecute({ ...basePayload, message: 'codex reads an attachment' });

    expect(vi.mocked(checkPermission).mock.calls[0]?.[0]).toMatchObject({
      tool: 'Bash',
      input: { command },
      sessionDirRoot: session,
    });
    expect(approval).toEqual({ allowed: true });
    expect(socketClient.sendPermissionRequest).not.toHaveBeenCalled();
  });

  it('gives Codex the pictures of a message as pictures, and says where they are saved', async () => {
    vi.mocked(getDefaultClaudeCodeToken).mockResolvedValueOnce(codexCredential);
    vi.mocked(runCodexAgent).mockImplementationOnce(async function* () {
      yield { type: 'finish' };
    });
    const data = Buffer.from('pixels').toString('base64');

    await handleRemoteExecute({
      ...basePayload,
      message: 'put it on a clean desk',
      userMessageParts: [{ type: 'file', mimeType: 'image/jpeg', data }],
    });

    const { pictures = [], prompt } = vi.mocked(runCodexAgent).mock.calls[0][0];
    expect(pictures).toHaveLength(1);
    expect(readFileSync(pictures[0], 'utf8')).toBe('pixels');
    expect(prompt).toContain(pictures[0]);
    expect(prompt).toContain('put it on a clean desk');
  });
}
