import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExplainRequest } from '../../../../shared/types/explain';
import type { CredentialResult } from '../../credentials';
import type { askClaudeOnce } from '../one-shot';
import { cancelExplain, explain, prepareExplain } from '.';

const WORK: CredentialResult = {
  token: 'work',
  label: 'Work',
  isApiKey: false,
  type: 'claude-code',
};
const request = (id: string, chatId = 'chat-1'): ExplainRequest => ({
  id,
  chatId,
  selected: 'the lock file',
  reply: 'I deleted the lock file.',
  answering: 'why is it stuck',
  earlierReplies: [],
  explained: [],
  followUp: null,
});

/** A Claude that answers with the words it was asked to explain. */
const answering = () =>
  vi.fn<typeof askClaudeOnce>(async (_login, prompt, { onText }) => {
    const { selected } = JSON.parse(await prompt);
    onText?.('It means');
    return { text: ` It means ${selected}. ` };
  });
const until = (signal: AbortSignal | undefined) =>
  new Promise<null>((resolve) => signal?.addEventListener('abort', () => resolve(null)));

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  // Drops any Claude still waiting for a question, so no test starts with another's.
  await vi.runAllTimersAsync();
  vi.useRealTimers();
});

describe('explain', () => {
  it('passes on the words as they arrive and names the login that answered', async () => {
    const onText = vi.fn();
    const ask = answering();
    const result = await explain(request('a'), onText, { findLogin: async () => WORK, ask });

    expect(onText).toHaveBeenCalledWith('It means');
    expect(result).toEqual({ status: 'answered', text: 'It means the lock file.', login: 'Work' });
  });

  it('sends nothing when no Claude login is signed in', async () => {
    const ask = answering();
    const findLogin = async () => ({ ...WORK, token: null, label: null });

    expect(await explain(request('a'), vi.fn(), { findLogin, ask })).toEqual({
      status: 'no-login',
    });
    expect(ask).not.toHaveBeenCalled();
  });

  it('is cancelled by a panel closed before the login was found', async () => {
    const ask = answering();
    let found = (_login: CredentialResult): void => {};
    const findLogin = () => new Promise<CredentialResult>((resolve) => (found = resolve));

    const result = explain(request('a'), vi.fn(), { findLogin, ask });
    cancelExplain('a');
    found(WORK);

    expect(await result).toEqual({ status: 'failed', login: null });
    expect(ask).not.toHaveBeenCalled();
  });

  it('gives up after thirty seconds, naming the login that did not answer', async () => {
    const ask = vi.fn<typeof askClaudeOnce>((_login, _prompt, { signal }) => until(signal));
    const result = explain(request('a'), vi.fn(), { findLogin: async () => WORK, ask });
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await result).toEqual({ status: 'failed', login: 'Work' });
  });
});

describe('prepareExplain', () => {
  it('starts one Claude for the chat, which answers its next question only', async () => {
    const ask = answering();
    const deps = { findLogin: async () => WORK, ask };
    prepareExplain('chat-1', deps);
    prepareExplain('chat-1', deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(ask).toHaveBeenCalledOnce();

    expect(await explain(request('a'), vi.fn(), deps)).toMatchObject({ status: 'answered' });
    expect(ask).toHaveBeenCalledOnce();
    expect(await explain(request('b'), vi.fn(), deps)).toMatchObject({ status: 'answered' });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('looks for the login again when it could not be read ahead of the question', async () => {
    const findLogin = vi.fn(async () => WORK).mockRejectedValueOnce(new Error('keychain'));
    const deps = { findLogin, ask: answering() };
    prepareExplain('chat-1', deps);
    await vi.advanceTimersByTimeAsync(0);

    expect(await explain(request('a'), vi.fn(), deps)).toMatchObject({ status: 'answered' });
  });

  it('looks for a login again when the person signed in after there was none', async () => {
    const findLogin = vi
      .fn(async () => WORK)
      .mockResolvedValueOnce({ ...WORK, token: null, label: null });
    const deps = { findLogin, ask: answering() };
    prepareExplain('chat-1', deps);
    await vi.advanceTimersByTimeAsync(0);

    expect(await explain(request('a'), vi.fn(), deps)).toMatchObject({ status: 'answered' });
  });

  it('stops that Claude when no question comes, or another chat is reached for', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const ask = vi.fn<typeof askClaudeOnce>((_login, _prompt, { signal }) => {
      signals.push(signal);
      return until(signal);
    });
    const deps = { findLogin: async () => WORK, ask };
    prepareExplain('chat-1', deps);
    await vi.advanceTimersByTimeAsync(0);
    prepareExplain('chat-2', deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, false]);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
  });
});
