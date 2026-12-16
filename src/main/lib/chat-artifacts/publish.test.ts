import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChatArtifact } from '../../../shared/types/chat-artifacts';
import type { UIMessageChunk } from '../claude/types';
import {
  endChatArtifacts,
  publishChatArtifact,
  withChatArtifacts,
  withChatArtifactsSync,
} from './publish';

const ROOT = path.join(path.sep, 'tmp', 'frink-artifacts-test');
const SUB_CHAT = 'subchat0001';

function screenshot(id: string, subChatId = SUB_CHAT): ChatArtifact {
  const file = (variant: string) => ({
    path: path.join(ROOT, subChatId, `${id}.${variant}.jpg`),
    width: 10,
    height: 10,
    bytes: 1,
    mime: 'image/jpeg' as const,
  });
  return {
    v: 1,
    id,
    createdAt: 0,
    kind: 'screenshot',
    page: { url: 'http://localhost:3000/' },
    view: file('view'),
    full: file('full'),
  };
}

const publish = (executionId: string, artifact: ChatArtifact) =>
  publishChatArtifact(executionId, SUB_CHAT, artifact, ROOT);

const toolOutput = (toolCallId: string): UIMessageChunk => ({
  type: 'tool-output-available',
  toolCallId,
  output: { content: [{ type: 'text', text: 'ok' }] },
});

/** A provider stream whose tool runs (and publishes) while the stream is being read. */
async function* providerStream(
  steps: Array<UIMessageChunk | (() => void)>,
): AsyncGenerator<UIMessageChunk> {
  for (const step of steps) {
    if ('type' in step) yield step;
    else step();
  }
}

async function collect(stream: AsyncIterable<UIMessageChunk>): Promise<string[]> {
  const seen: string[] = [];
  for await (const chunk of stream) seen.push(chunk.type);
  return seen;
}

describe('withChatArtifacts', () => {
  it('emits a published card before the tool output that follows it', async () => {
    const exec = 'exec-before-output';
    const stream = providerStream([
      { type: 'tool-input-available', toolCallId: 't1', toolName: 'x', input: {} },
      () => expect(publish(exec, screenshot('shot0001'))).toBe(true),
      toolOutput('t1'),
      { type: 'finish' },
    ]);
    expect(await collect(withChatArtifacts(stream, exec))).toEqual([
      'tool-input-available',
      'data-chat-artifact',
      'tool-output-available',
      'finish',
    ]);
  });

  it('flushes a card published after the last chunk when the stream ends normally', async () => {
    const exec = 'exec-flush';
    const stream = providerStream([
      toolOutput('t1'),
      () => expect(publish(exec, screenshot('shot0002'))).toBe(true),
    ]);
    expect(await collect(withChatArtifacts(stream, exec))).toEqual([
      'tool-output-available',
      'data-chat-artifact',
    ]);
  });

  it('discards queued cards when the consumer stops early, as an aborted turn does', async () => {
    const exec = 'exec-abort';
    const stream = providerStream([{ type: 'start' }, toolOutput('t1')]);
    const seen: string[] = [];
    for await (const chunk of withChatArtifacts(stream, exec)) {
      seen.push(chunk.type);
      expect(publish(exec, screenshot('shot0003'))).toBe(true);
      break;
    }
    expect(seen).toEqual(['start']);
    expect(publish(exec, screenshot('shot0004'))).toBe(false);
  });

  it('refuses to publish for an execution that never started or has ended', async () => {
    expect(publish('exec-unknown', screenshot('shot0005'))).toBe(false);
    const exec = 'exec-ended';
    await collect(withChatArtifacts(providerStream([{ type: 'finish' }]), exec));
    expect(publish(exec, screenshot('shot0006'))).toBe(false);
  });

  it('refuses an artifact whose files sit outside its own sub-chat folder', async () => {
    const exec = 'exec-foreign-path';
    const results: boolean[] = [];
    const stream = providerStream([
      () => results.push(publish(exec, screenshot('shot0007', 'othersubchat1'))),
      { type: 'finish' },
    ]);
    expect(await collect(withChatArtifacts(stream, exec))).toEqual(['finish']);
    expect(results).toEqual([false]);
  });

  it('strips inline image data from tool output on the way through', async () => {
    const exec = 'exec-strip';
    const image: UIMessageChunk = {
      type: 'tool-output-available',
      toolCallId: 't1',
      output: { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
    };
    const out: UIMessageChunk[] = [];
    for await (const chunk of withChatArtifacts(providerStream([image]), exec)) {
      out.push(chunk);
    }
    expect(out).toEqual([
      {
        type: 'tool-output-available',
        toolCallId: 't1',
        output: { content: [{ type: 'image', mimeType: 'image/png', omitted: true }] },
      },
    ]);
  });
});

describe('withChatArtifactsSync', () => {
  const execution = (id: string) => ({
    executionContextId: id,
    abortController: new AbortController(),
  });
  const types = (chunks: Iterable<UIMessageChunk>) => [...chunks].map((chunk) => chunk.type);

  it('carries a card published between messages into the next message, ahead of its chunks', () => {
    const turn = execution('sync-next-message');
    expect(types(withChatArtifactsSync([{ type: 'start' }], turn))).toEqual(['start']);
    expect(publish('sync-next-message', screenshot('shot0008'))).toBe(true);
    expect(types(withChatArtifactsSync([toolOutput('t1'), { type: 'finish' }], turn))).toEqual([
      'data-chat-artifact',
      'tool-output-available',
      'finish',
    ]);
    expect(publish('sync-next-message', screenshot('shot0009'))).toBe(false);
  });

  it('discards queued cards and refuses new ones once the turn is aborted', () => {
    const turn = execution('sync-abort');
    types(withChatArtifactsSync([{ type: 'start' }], turn));
    expect(publish('sync-abort', screenshot('shot0010'))).toBe(true);
    turn.abortController.abort();
    expect(publish('sync-abort', screenshot('shot0011'))).toBe(false);
    expect(types(withChatArtifactsSync([toolOutput('t1')], turn))).toEqual([
      'tool-output-available',
    ]);
  });

  it('discards a card when the turn ends without a finish, and refuses later ones', () => {
    const turn = execution('sync-no-finish');
    types(withChatArtifactsSync([{ type: 'start' }], turn));
    expect(publish('sync-no-finish', screenshot('shot0012'))).toBe(true);
    endChatArtifacts('sync-no-finish');
    expect(publish('sync-no-finish', screenshot('shot0013'))).toBe(false);
    expect(types(withChatArtifactsSync([{ type: 'finish' }], turn))).toEqual(['finish']);
  });

  it('keeps only the newest 32 cards when a turn publishes more than it streams', () => {
    const turn = execution('sync-cap');
    types(withChatArtifactsSync([{ type: 'start' }], turn));
    for (let i = 0; i < 40; i += 1) publish('sync-cap', screenshot(`shot${1000 + i}`));
    const parts = [...withChatArtifactsSync([{ type: 'finish' }], turn)].filter(
      (chunk) => chunk.type === 'data-chat-artifact',
    );
    expect(parts).toHaveLength(32);
    expect(parts[0]).toMatchObject({ id: 'shot1008' });
  });
});
