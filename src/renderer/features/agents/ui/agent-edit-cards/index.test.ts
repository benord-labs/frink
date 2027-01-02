import { describe, expect, it } from 'vitest';
import type { MessagePart } from '../../stores/message-store';
import { editCardParts } from '.';

const DIFF = '@@ -4,2 +4,3 @@ function total() {\n const a = 1;\n-old\n+new\n+more\n';

const edit = (input: MessagePart['input'], output?: MessagePart['output']): MessagePart => ({
  type: 'tool-Edit',
  toolCallId: 'call',
  state: 'output-available',
  input,
  output,
});

describe('editCardParts', () => {
  it('gives every file of a Codex patch its own card', () => {
    const cards = editCardParts(
      edit({
        changes: [
          { path: '/p/a.ts', kind: { type: 'update' }, diff: DIFF },
          { path: '/p/new.ts', kind: { type: 'add' }, diff: 'one\ntwo\n' },
          { path: '/p/old.ts', kind: { type: 'delete' }, diff: 'gone\n' },
        ],
      }),
    );
    expect(cards.map((card) => card.input)).toEqual([
      {
        file_path: '/p/a.ts',
        structuredPatch: [
          { oldStart: 4, newStart: 4, lines: [' const a = 1;', '-old', '+new', '+more'] },
        ],
      },
      {
        file_path: '/p/new.ts',
        structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['+one', '+two'] }],
      },
      {
        file_path: '/p/old.ts',
        structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['-gone'] }],
      },
    ]);
    expect(new Set(cards.map((card) => card.toolCallId)).size).toBe(3);
  });

  it('leaves the note about a moved file out of the change', () => {
    const [card] = editCardParts(
      edit({
        changes: [
          { path: '/p/a.ts', kind: { type: 'update' }, diff: `${DIFF}\n\nMoved to: /p/b.ts` },
        ],
      }),
    );
    expect(card?.input?.structuredPatch).toEqual([
      { oldStart: 4, newStart: 4, lines: [' const a = 1;', '-old', '+new', '+more'] },
    ]);
  });

  it('still names a Codex file when its change is missing or empty', () => {
    const cards = editCardParts(
      edit({
        changes: [{ path: '/p/a.ts' }, { path: '/p/b.ts', kind: { type: 'add' }, diff: '' }],
      }),
    );
    expect(cards.map((card) => card.input)).toEqual([
      { file_path: '/p/a.ts', structuredPatch: [] },
      { file_path: '/p/b.ts', structuredPatch: [] },
    ]);
  });

  it('reads the diff Cursor answers with, and keeps a removed line that looks like a file name', () => {
    const output = {
      output: '--- a/q.sql\n+++ b/q.sql\n@@ -1 +0,0 @@\n--- a comment\n@@ -9 +8 @@\n-x\n+y\n',
    };
    const [card] = editCardParts(edit({ file_path: '/p/q.sql' }, output));
    expect(card?.input).toEqual({
      file_path: '/p/q.sql',
      structuredPatch: [
        { oldStart: 1, newStart: 0, lines: ['--- a comment'] },
        { oldStart: 9, newStart: 8, lines: ['-x', '+y'] },
      ],
    });
  });

  it('keeps an empty line inside a change, and drops the note about the last line', () => {
    const output = { output: '@@ -1,3 +1,3 @@\n a\n\n-b\n\\ No newline at end of file\n+c\n' };
    const [card] = editCardParts(edit({ file_path: '/p/a.ts' }, output));
    expect(card?.input?.structuredPatch).toEqual([
      { oldStart: 1, newStart: 1, lines: [' a', ' ', '-b', '+c'] },
    ]);
  });

  it('passes every other edit through untouched', () => {
    const claude = edit({ file_path: '/p/a.ts' }, { structuredPatch: [{ lines: ['+a'] }] });
    const copilot = edit({ file_path: '/p/a.ts', new_string: 'b' }, { output: 'File updated' });
    const streaming = edit({});
    for (const part of [claude, copilot, streaming]) expect(editCardParts(part)).toEqual([part]);
  });
});
