import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { createTransformer } from '../../src/main/lib/claude/transform';
import type { UIMessageChunk } from '../../src/main/lib/claude/types';

const FAKE_CLAUDE =
  process.env.FAKE_CLAUDE ?? join(import.meta.dirname, 'fake-bin', 'darwin-arm64', 'claude');

/** One streamed perf turn from the fake, every stdout line run through the app's own transform. */
async function streamedTurn(): Promise<UIMessageChunk[]> {
  const child = spawn('node', [FAKE_CLAUDE], { env: { ...process.env, QA_STREAM_SECONDS: '0.2' } });
  /** A stdin line the fake reads: its control protocol or the user's message. */
  type StdinLine = {
    type: 'control_request' | 'control_response' | 'user';
    request_id?: string;
    request?: { subtype: string; hooks: { Stop: { hookCallbackIds: string[] }[] } };
    response?: { subtype: string; request_id: string };
    message?: { role: 'user'; content: string };
  };
  const write = (line: StdinLine) => child.stdin.write(`${JSON.stringify(line)}\n`);
  const transform = createTransformer();
  const chunks: UIMessageChunk[] = [];
  write({
    type: 'control_request',
    request_id: 'init',
    request: { subtype: 'initialize', hooks: { Stop: [{ hookCallbackIds: ['stop'] }] } },
  });
  write({
    type: 'user',
    message: { role: 'user', content: 'Stream a long answer for the perf run.' },
  });
  for await (const line of createInterface({ input: child.stdout })) {
    const message = JSON.parse(line);
    if (message.type === 'control_request' && message.request?.subtype === 'hook_callback')
      write({
        type: 'control_response',
        response: { subtype: 'success', request_id: message.request_id },
      });
    if (message.type === 'control_request' || message.type === 'control_response') continue;
    chunks.push(...transform(message));
    if (message.type === 'result') break;
  }
  child.kill();
  return chunks;
}

describe('fake claude streamed perf reply', () => {
  // The adapter skips the consolidating assistant text only while the streamed block is still
  // open; sent after content_block_stop it became a second copy of every segment.
  it('reaches the transcript as one text part per segment, not two', async () => {
    const chunks = await streamedTurn();
    const parts = chunks
      .filter((c) => c.type === 'text-start')
      .map((start) =>
        chunks
          .filter((c) => c.type === 'text-delta' && 'id' in c && c.id === start.id)
          .map((c) => ('delta' in c ? c.delta : ''))
          .join(''),
      );
    expect(parts).toHaveLength(4);
    expect(parts.every((text) => text.length > 0)).toBe(true);
  });
});
