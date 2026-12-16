/** Registers the screenshot-artifact stream test inside the parent handleRemoteExecute block,
 * whose credential, client and turn mocks it relies on. */

import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { publishChatArtifact } from '../../../chat-artifacts';
import type { UIMessageChunk } from '../../../claude/types';
import { getDefaultClaudeCodeToken } from '../../../credentials';
import * as socketClient from '../../client';
import type { ExecutorPermissionHarness } from '../executor-codex-permissions';

type ChatArtifactStreamHarness = Pick<
  ExecutorPermissionHarness,
  'basePayload' | 'handleRemoteExecute'
>;

export function registerChatArtifactStreamTests({
  basePayload,
  handleRemoteExecute,
}: ChatArtifactStreamHarness): void {
  it('puts a screenshot a tool published into the stream and keeps its pixels out of the transcript', async () => {
    vi.mocked(getDefaultClaudeCodeToken).mockResolvedValue({
      token: null,
      isApiKey: false,
      type: 'opencode',
      label: 'OpenCode',
      passthrough: true,
    });
    const dir = path.join('/mock/userData', 'chat-artifacts', basePayload.subChatId);
    const file = (variant: string) => ({
      path: path.join(dir, `shot01.${variant}.jpg`),
      width: 2,
      height: 2,
      bytes: 1,
      mime: 'image/jpeg' as const,
    });
    const deps = {
      runtimeFor: (): 'acp' => 'acp',
      async *startAcpTurn(): AsyncGenerator<UIMessageChunk, void, undefined> {
        yield { type: 'tool-input-available', toolCallId: 't1', toolName: 'x', input: {} };
        publishChatArtifact('exec-context-1', basePayload.subChatId, {
          v: 1,
          id: 'shot01',
          createdAt: 0,
          kind: 'screenshot',
          page: { url: 'http://localhost:3000/' },
          view: file('view'),
          full: file('full'),
        });
        yield {
          type: 'tool-output-available',
          toolCallId: 't1',
          output: { content: [{ type: 'image', data: 'BASE64', mimeType: 'image/jpeg' }] },
        };
        yield { type: 'finish' };
      },
    };

    await handleRemoteExecute({ ...basePayload, message: 'look' }, deps);
    await new Promise((resolve) => setImmediate(resolve));

    const streamed = vi.mocked(socketClient.sendStreamChunkDirect).mock.calls.map(([s]) => s.chunk);
    expect(streamed).toEqual([
      expect.objectContaining({ type: 'tool-input-available' }),
      expect.objectContaining({ type: 'data-chat-artifact', id: 'shot01' }),
      expect.objectContaining({ type: 'tool-output-available' }),
      expect.objectContaining({ type: 'finish' }),
    ]);
    expect(JSON.stringify(streamed)).not.toContain('BASE64');
    const [complete] = vi.mocked(socketClient.sendExecuteCompleteDirect).mock.calls.at(-1) ?? [];
    expect(complete?.finalParts).toContainEqual(
      expect.objectContaining({ type: 'data-chat-artifact', id: 'shot01' }),
    );
  });
}
