import { describe, expect, it } from 'vitest';
import { CHAT_ARTIFACT_PART_TYPE } from '../../types/chat-artifacts';
import { assistantPartsStateFromChunks } from './index';

describe('chat artifact parts survive into the persisted parts', () => {
  it('keeps the card as its own part, after the text it interrupts', () => {
    const data = { v: 1, id: 'shot1', kind: 'screenshot' };
    const chunks = [
      { type: 'text-delta', delta: 'Looking at the page' },
      { type: CHAT_ARTIFACT_PART_TYPE, id: 'shot1', data },
      { type: 'text-delta', delta: 'Done' },
    ];
    const parts = assistantPartsStateFromChunks(chunks).parts;
    expect(parts).toEqual([
      { type: 'text', text: 'Looking at the page' },
      { type: CHAT_ARTIFACT_PART_TYPE, id: 'shot1', data },
      { type: 'text', text: 'Done' },
    ]);
  });
});
