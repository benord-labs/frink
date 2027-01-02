// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppBotRequest, BotItem } from '../../../../../shared/types/bot';
import { BOT_ITEM } from '@/lib/test-utils/bot-home';
import { BotWork } from './index';

afterEach(cleanup);

const ALWAYS: AppBotRequest = {
  sites: ['https://shop.example', 'http://old.example'],
  why: 'List what you add',
};

function show(item: Partial<BotItem>, isLater = false, folded = false) {
  const actions = {
    onDecide: vi.fn(),
    onSend: vi.fn(),
    onDone: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenPicture: vi.fn(),
    onOpenProof: vi.fn(),
  };
  render(
    <BotWork item={{ ...BOT_ITEM, ...item }} isLater={isLater} folded={folded} {...actions} />,
  );
  return actions;
}
const press = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('BotWork', () => {
  it('keeps the words of a question the owner put aside', () => {
    show({ state: 'cancelled', said: 'no', question: 'It has a crack. Message them?' });
    expect(screen.getByText(/I had asked: It has a crack\. Message them\?/)).toBeTruthy();
  });

  it.each([
    { state: 'needs_you', ask: 'question' },
    { state: 'cancelled', said: 'no' },
  ] as const)('shows all the words a question is about, in a box of their own: $state', (at) => {
    const preview = `To: Ana\n\n${'Does Friday at 10 still work?\n'.repeat(12)}`;
    show({ ...at, question: 'Shall I answer Ana?', preview }, false, true);
    expect(screen.getByRole('blockquote').textContent).toBe(preview);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('sends the words that stand there with one press, and has no such button without them', () => {
    const asks = { state: 'needs_you', ask: 'question', question: 'May I send this?' } as const;
    const { onSend } = show({ ...asks, preview: 'To: Ana\n\nFriday?' });
    press('Yes, send it');
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ id: 'job-1', words: 'To: Ana\n\nFriday?' });
    cleanup();
    show(asks);
    expect(screen.queryByRole('button', { name: 'Yes, send it' })).toBeNull();
  });

  it.each([true, false])('says when it reads what was written since: %s', (isReading) => {
    show({ state: 'needs_you', ask: 'question', question: 'Message them?', isReading });
    expect(screen.queryByRole('status') !== null).toBe(isReading);
  });

  it('shows what "always" covers beside it, and sends back exactly that', () => {
    const { onDecide } = show({ always: ALWAYS });
    const button = screen.getByRole('button', { name: 'Yes, always' });
    const note = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toBe('shop.example, http://old.example: List what you add');
    press('Yes, always');
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ id: 'job-1', say: 'always', shown: ALWAYS });
  });

  it('offers "always" under a message that a page waits to send too', () => {
    const asks = { state: 'needs_you', ask: 'question', question: 'May I send this?' } as const;
    const { onDecide } = show({ ...asks, preview: 'To: Ana', always: ALWAYS });
    press('Yes, always');
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({
      id: 'job-1',
      say: 'always',
      shown: ALWAYS,
      words: 'To: Ana',
    });
  });

  it('never offers "always" without saying what it covers', () => {
    const { onDecide } = show({ always: null });
    expect(screen.queryByRole('button', { name: 'Yes, always' })).toBeNull();
    press('Not now');
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ id: 'job-1', say: 'no' });
  });

  it('says why the app asks, and shows the exact words a yes would send', () => {
    show({ says: 'you bought a blue phone', preview: 'Blue phone, £90\nCollect today' });
    expect(screen.getByText(/says you bought a blue phone/)).toBeTruthy();
    expect(screen.getByRole('blockquote').textContent).toBe('Blue phone, £90\nCollect today');
  });

  it('shows the picture a yes would send, full size when pressed', () => {
    const { onOpenPicture } = show({ picture: 'frink-attachment://bot/job/job-1/0.png' });
    press('Open the picture');
    expect(onOpenPicture).toHaveBeenCalledOnce();
  });

  it('names a job that began without a question, while it can still be stopped', () => {
    show({ state: 'running', said: 'always' });
    expect(screen.getByText(/asked: List the blue phone/)).toBeTruthy();
    cleanup();
    show({ state: 'done', said: 'always', summary: 'Posted.' });
    expect(screen.queryByText(/List the blue phone/)).toBeNull();
  });

  it('stops while it works', () => {
    const { onStop } = show({ state: 'running', live: { doing: 'Adding photos', picture: null } });
    expect(screen.getByText('Adding photos')).toBeTruthy();
    press('Stop');
    expect(onStop).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it('asks one question at a time, answered in the message box', () => {
    const question = {
      state: 'needs_you',
      ask: 'question',
      question: 'Which size?',
      title: 'Buy socks',
    } as const;
    const { onDecide } = show(question);
    expect(screen.getByText('Which size?')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    press('Not now');
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ id: 'job-1', say: 'no' });
    cleanup();
    show(question, true);
    expect(screen.getByText('Next: Which size?')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('shows all that the next one would do, as "yes, both" is a yes to it', () => {
    show({ state: 'waiting', title: 'Watch lamps', preview: 'Look for a lamp.' }, true);
    expect(screen.getByText('Next: Watch lamps')).toBeTruthy();
    expect(screen.getByText('Look for a lamp.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('opens the page to sign in, then carries on', () => {
    const { onOpenPage, onDone } = show({
      state: 'needs_you',
      ask: 'sign_in',
      question: 'Sign in to Shop first.',
    });
    press('Sign in');
    expect(onOpenPage).toHaveBeenCalledOnce();
    press('I’m done');
    expect(onDone).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it('shows a card only when there is something to see', () => {
    const { onOpenProof } = show({
      state: 'done',
      summary: 'It is listed.',
      proofLink: 'https://shop.example/1',
    });
    // Its title is what the bot was asked to do, so here it would read as an order to the owner
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.queryByText(BOT_ITEM.title)).toBeNull();
    press('See it');
    expect(onOpenProof).toHaveBeenCalledOnce();
    cleanup();
    show({ state: 'done', summary: 'Nothing new.' });
    expect(screen.getByText('Nothing new.')).toBeTruthy();
    expect(screen.queryByText(BOT_ITEM.title)).toBeNull();
  });

  it('shows every photo news came with, each full size when pressed', () => {
    const photos = [
      'frink-attachment://bot/job/job-1/0.jpg',
      'frink-attachment://bot/job/job-1/1.jpg',
    ];
    const { onOpenPicture } = show({ state: 'done', isNews: true, picture: photos[0], photos });
    press('Open photo 2 of 2');
    expect(onOpenPicture).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ photos }), 1);
    const [first] = document.querySelectorAll('img');
    fireEvent.error(first);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('says which job went wrong and why, and tries it again', () => {
    const { onRetry } = show({ state: 'failed', summary: 'The shop was closed.' });
    expect(
      screen.getByText('I couldn’t finish “List the blue phone”. The shop was closed.'),
    ).toBeTruthy();
    press('Try again');
    expect(onRetry).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it.each([
    ['no' as const, 'OK, skipped: List the blue phone.'],
    [null, 'Stopped: List the blue phone.'],
  ])('tells a no (%s) from a stop', (said, words) => {
    show({ state: 'cancelled', said });
    expect(screen.getByText(words)).toBeTruthy();
  });

  it('says which news a task was for when its run failed or was stopped', () => {
    const run = { app: null, title: 'Look up the price', says: 'You bought an iPhone 13' };
    show({ ...run, state: 'failed', summary: 'The shop was closed.' });
    expect(
      screen.getByText(
        'I couldn’t finish “Look up the price” for: You bought an iPhone 13. The shop was closed.',
      ),
    ).toBeTruthy();
    cleanup();
    show({ ...run, state: 'cancelled' });
    expect(
      screen.getByText('Stopped: Look up the price for: You bought an iPhone 13.'),
    ).toBeTruthy();
  });

  it("shows an app's news as its own words, with nothing to answer", () => {
    show({
      isNews: true,
      state: 'done',
      ask: null,
      title: 'You bought a phone',
      summary: 'You bought an iPhone 13 for £120',
    });
    expect(screen.getByText('Stockroom').parentElement?.textContent).toBe('Stockroom says');
    expect(screen.getByText('You bought an iPhone 13 for £120').className).toMatch(/\bring-1\b/);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('says what the bot last found under the news, as its own words', () => {
    const found = 'What I last found, Wednesday 10 Jun: The pink phone has sold.';
    show({ isNews: true, state: 'done', ask: null, summary: 'A pink phone for £340', found });
    expect(screen.getByText('A pink phone for £340').className).toMatch(/\bring-1\b/);
    expect(screen.getByText(found).className).not.toMatch(/\bring-1\b/);
  });

  it('says it understood "always"', () => {
    show({ state: 'queued', said: 'always' });
    expect(screen.getByText('Will do, every time.')).toBeTruthy();
  });
});

it('folds a current question and expands it on request', () => {
  const actions = {
    onDecide: vi.fn(),
    onSend: vi.fn(),
    onDone: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenPicture: vi.fn(),
    onOpenProof: vi.fn(),
  };
  const question = 'Which shop? '.repeat(60);
  render(
    <BotWork
      item={{ ...BOT_ITEM, state: 'needs_you', ask: 'question', question }}
      folded
      {...actions}
    />,
  );
  expect(screen.getByText(question.trim()).className).toBe('line-clamp-3');
  press('Show more');
  expect(screen.getByText(question.trim()).className).toBe('');
  press('Show less');
  expect(screen.getByText(question.trim()).className).toBe('line-clamp-3');
});

it('shows a short question in full, and folds one of many short lines', () => {
  const ask = (question: string) =>
    show({ state: 'needs_you', ask: 'question', question }, false, true);
  ask('Red or blue?');
  expect(screen.getByText('Red or blue?').className).toBe('');
  cleanup();
  ask('Which?\nRed\nBlue\nGreen');
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
});
