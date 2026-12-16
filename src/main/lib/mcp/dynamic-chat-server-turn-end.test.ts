import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChatArtifact } from '../../../shared/types/chat-artifacts';
import { publishChatArtifact, withChatArtifactsSync } from '../chat-artifacts';
import { clearCurrentExecutionChat } from './dynamic-chat-server';

const ROOT = path.join(path.sep, 'tmp', 'frink-artifacts-turn-end');
const SUB_CHAT = 'subchat0001';
const file = {
  path: path.join(ROOT, SUB_CHAT, 'shot0001.view.jpg'),
  width: 1,
  height: 1,
  bytes: 1,
};
const ARTIFACT: ChatArtifact = {
  v: 1,
  id: 'shot0001',
  createdAt: 0,
  kind: 'screenshot',
  page: { url: 'http://localhost:3000/' },
  view: { ...file, mime: 'image/jpeg' },
  full: { ...file, mime: 'image/jpeg' },
};

describe('execution end', () => {
  it("discards a turn's unshown chat artifacts and refuses later ones", () => {
    const turn = { executionContextId: 'turn-end', abortController: new AbortController() };
    expect([...withChatArtifactsSync([{ type: 'start' }], turn)]).toEqual([{ type: 'start' }]);
    expect(publishChatArtifact('turn-end', SUB_CHAT, ARTIFACT, ROOT)).toBe(true);

    clearCurrentExecutionChat('turn-end');

    expect(publishChatArtifact('turn-end', SUB_CHAT, ARTIFACT, ROOT)).toBe(false);
    expect([...withChatArtifactsSync([{ type: 'finish' }], turn)]).toEqual([{ type: 'finish' }]);
  });
});
