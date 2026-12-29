import { expect, it } from 'vitest';
import type { MobileToolPart } from '@frink/shared/types/remote/mobile-agent';
import type { PendingMessage } from '../../../lib/chat/pending';
import { doingNow } from './doing';

const step = (name: string, state: MobileToolPart['state']): MobileToolPart => ({
  type: 'tool',
  id: name,
  name,
  state,
});
const asked: PendingMessage = { id: 'u', role: 'user', text: 'Any lamps?' };
const turn = (...parts: NonNullable<PendingMessage['parts']>) => ({
  messages: [asked, { id: 'a', role: 'assistant', text: '', parts }],
});

it('says what the computer says it does, before anything read from its steps', () => {
  const steps = turn(step('WebSearch', 'running'));
  expect(doingNow(steps, 'Pressing a button')).toEqual({ words: 'Pressing a button' });
  expect(doingNow(steps, null)).toEqual({ words: 'Searching web' });
});

it('names the app of a connected tool, never the tool', () => {
  const steps = turn(step('mcp__app_stockroom__list_lamps', 'running'));
  expect(doingNow(steps, undefined)).toEqual({ words: 'Checking Stockroom' });
});

it('types until it has said something', () => {
  expect(doingNow({ messages: [asked] }, null)).toBe('typing');
  expect(doingNow(turn({ type: 'text', text: 'Two so far.' }), null)).toBeNull();
});
