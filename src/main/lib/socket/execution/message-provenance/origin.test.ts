import { describe, expect, it } from 'vitest';
import type { MessageSendPayload } from '../../client';
import { classifyMessageOrigin, describeDelivery, typedIn } from './origin';

const typed: MessageSendPayload = {
  chatId: 'c1',
  subChatId: 's-typed',
  projectId: 'p1',
  trigger: 'submit-message',
  userMessage: { id: 'u-typed', role: 'user', parts: [{ type: 'text', text: 'I edited it' }] },
};

// A dispatched message's metadata arrives over IPC with the marker beside its declared keys.
const dispatchedMetadata = { sessionId: 'sess-1', source: 'flow-dispatch' };

const classify = (over: Partial<MessageSendPayload> = {}, text = 'I edited it') =>
  classifyMessageOrigin({ ...typed, ...over }, text);

describe('classifyMessageOrigin', () => {
  it('identifies ordinary composer, park-answer and mobile sends', () => {
    expect(classify()).toEqual({ source: 'person', kind: 'message' });
    expect(classify({ expectedFlowTaskId: 'task-1' })).toEqual({
      source: 'person',
      kind: 'message',
    });
  });

  it('preserves machine-marker precedence and separates task dispatch from Flow evidence', () => {
    expect(classify({ dispatchTaskId: 'task-1' })).toEqual({ source: 'internal', kind: 'message' });
    expect(
      classify({ approvedPlanContext: { planId: 'p', planText: 'x' }, dispatchTaskId: 't' }),
    ).toEqual({ source: 'internal', kind: 'plan_approval' });
    expect(classify({ trigger: 'regenerate-message', dispatchTaskId: 't' })).toEqual({
      source: 'internal',
      kind: 'regenerate',
    });
    expect(
      classify({ userMessage: { ...typed.userMessage, metadata: dispatchedMetadata } }),
    ).toEqual({ source: 'flow', kind: 'message' });
    expect(classify({}, '<!--FRINK_HIDDEN_WAKE-->Continue the paused run.')).toEqual({
      source: 'internal',
      kind: 'wake',
    });
  });

  it('never takes what another agent wrote for the owner’s words', () => {
    const metadata = { source: 'sub-agent' as const };
    expect(classify({ userMessage: { ...typed.userMessage, metadata } })).toEqual({
      source: 'internal',
      kind: 'message',
    });
  });

  it('requires the exact marker value, not a look-alike', () => {
    const lookalike = { sessionId: 'sess-1', source: 'flow-dispatch-ish' };
    expect(classify({ userMessage: { ...typed.userMessage, metadata: lookalike } })).toEqual({
      source: 'person',
      kind: 'message',
    });
  });
});

describe('describeDelivery', () => {
  it('pairs the classification with the send’s own dispatch task id', () => {
    expect(describeDelivery({ ...typed, dispatchTaskId: 'task-9' }, 'go')).toEqual({
      messageOrigin: { source: 'internal', kind: 'message' },
      dispatchTaskId: 'task-9',
    });
  });

  it('carries the stored message’s source stamp, and never a dispatch id from its metadata', () => {
    const metadata = { sessionId: 'sess-1', source: 'work-queue', dispatchTaskId: 'spoofed' };
    const retry = { ...typed, trigger: 'regenerate-message' as const };
    expect(
      describeDelivery({ ...retry, userMessage: { ...typed.userMessage, metadata } }, 'go'),
    ).toEqual({
      messageOrigin: { source: 'internal', kind: 'regenerate' },
      dispatchTaskId: undefined,
      messageSource: 'work-queue',
    });
  });
});

describe('typedIn', () => {
  const from = (over: Partial<MessageSendPayload> = {}, text = 'No, wait') =>
    typedIn({
      ...typed,
      ...over,
      userMessage: { ...typed.userMessage, parts: [{ type: 'text', text }], ...over.userMessage },
    });
  const stamped = (metadata: MessageSendPayload['userMessage']['metadata']) =>
    from({
      userMessage: { id: 'u', role: 'user', parts: [{ type: 'text', text: 'x' }], metadata },
    });

  it('gives what a person typed, under the id it had since', () => {
    expect(from()).toEqual({ wrote: 'No, wait', id: 'u-typed' });
    const waited = { sessionId: 'sess-1', queuedAs: 'q1' };
    expect(stamped(waited)).toEqual({ wrote: 'x', id: 'q1' });
  });

  it.each([
    ['a turn its session began by itself', from({ selfStarted: true })],
    ['an older message sent again', from({ trigger: 'regenerate-message' })],
    ['a wake of Frink', from({}, '<!--FRINK_HIDDEN_WAKE-->Go on.')],
    ['a task', from({ dispatchTaskId: 't' })],
    ['another agent', stamped({ source: 'sub-agent' })],
    ['a secret that was saved', stamped({ source: 'secret-request' })],
    ['carrying on after a limit', stamped({ limitCarryOn: { at: 1 } })],
  ])('gives nothing for %s', (_who, words) => {
    expect(words).toBeNull();
  });
});
