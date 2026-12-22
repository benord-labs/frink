// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Operation } from '@trpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import {
  BRIEF_CHANGED,
  BRIEF_SHOWN,
  type Brief,
  type BriefAnswer,
  type BriefRow,
} from '../../../../shared/types/brief';
import { BriefPanel } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function row(id: string, title: string, options: string[], extra: Partial<BriefRow> = {}) {
  return {
    key: `ask:${id}`,
    kind: 'ask',
    chatId: id,
    subChatId: id,
    chat: `${id} chat`,
    project: null,
    title,
    why: `Why ${id} asks.`,
    options,
    since: Date.now() - 2 * 86_400_000,
    reply: { messageId: `m-${id}`, textHash: `h-${id}` },
    target: { chatId: id, subChatId: id },
    ...extra,
  } satisfies BriefRow;
}

const SHOP = row('shop', 'Start the shop builder?', ['Start it', 'Not yet']);
const REPOS = row('repos', 'Upgrade the other repos too?', ['Yes', 'Skip']);
const OLD = row('old', 'Rename the old project?', ['Rename it']);
const MERGE = row('merge', 'Pull request #7 is ready to merge', [], {
  kind: 'review',
  reply: null,
});
const FINISH = 'There is unfinished work in /shop-limits. Say what is left, then finish it.';
const LIMITS = row('limits', '72 changed files, untouched for 2 days', [FINISH], {
  key: 'unfinished:/shop-limits',
  kind: 'unfinished',
});

let brief: Brief;
let older: BriefRow[];
let answers: BriefAnswer[];
/** Why the main process turns the next answer down, if it does. */
let refusal: string | null;
let calls: Array<[string, unknown]>;
let listeners: Array<[string, () => void]>;
const preload = { setPending: vi.fn(), hide: vi.fn(), resize: vi.fn() };

async function answer(op: Operation) {
  if (op.type === 'mutation') calls.push([op.path, op.input]);
  // SAFETY: the panel is typed against the router, so each path carries that procedure's input.
  const input = op.input as { includeOlder: boolean; id: string; rowKey: string; text: string };
  switch (op.path) {
    case 'brief.get':
      return { ...brief, older: input.includeOlder ? older : [] };
    case 'brief.answers':
      return answers;
    case 'brief.answer': {
      const sent: BriefAnswer = {
        id: `answer-${calls.length}`,
        rowKey: input.rowKey,
        text: input.text,
        state: refusal ? 'refused' : 'held',
        sendsAt: Date.now() + 5_000,
        reason: refusal,
      };
      answers = [...answers.filter(({ rowKey }) => rowKey !== sent.rowKey), sent];
      return sent;
    }
    case 'brief.undo':
      answers = answers.map((held) => (held.id === input.id ? { ...held, state: 'undone' } : held));
      return answers.find(({ id }) => id === input.id);
    default:
      return null;
  }
}

function broadcast(channel: string) {
  act(() => {
    for (const [name, listener] of listeners) if (name === channel) listener();
  });
}

async function openPanel() {
  renderWithTrpc(<BriefPanel />, answer);
  await screen.findByRole('heading', { level: 1, name: /need|clear/ });
  return userEvent.setup();
}

const box = () => screen.getByRole('textbox');
const headline = () => screen.getByRole('heading', { level: 1 });
const rowButton = (title: string) => screen.getByRole('button', { name: new RegExp(title) });
const sentAnswers = () => calls.filter(([path]) => path === 'brief.answer').map(([, sent]) => sent);

beforeEach(() => {
  brief = {
    needs: [SHOP, REPOS],
    older: [],
    working: [],
    finished: [],
    unfinished: [],
    quiet: [],
    writing: false,
  };
  older = [];
  answers = [];
  refusal = null;
  calls = [];
  listeners = [];
  vi.clearAllMocks();
  vi.stubGlobal('desktopApi', {
    brief: preload,
    on: (channel: string, listener: () => void) => {
      const entry: [string, () => void] = [channel, listener];
      listeners.push(entry);
      return () => listeners.splice(listeners.indexOf(entry), 1);
    },
  });
});

describe('BriefPanel', () => {
  it('says what needs the person and opens the first question, ready to type', async () => {
    brief.finished = [{ key: 'done', title: 'Tests', detail: 'All pass', target: null }];
    await openPanel();

    expect(headline()).toHaveTextContent(
      'Two things need you. One finished since you last looked.',
    );
    expect(rowButton(SHOP.title)).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('shop chat · waiting 2 days')).toBeInTheDocument();
    expect(screen.getByText('Why shop asks.')).toBeInTheDocument();
    expect(box()).toHaveFocus();
    expect(box()).toHaveAccessibleName(`Your answer to: ${SHOP.title}`);
  });

  it('answers from the keyboard: down to the next question, right to its second answer', async () => {
    const user = await openPanel();
    await user.keyboard('{ArrowDown}{ArrowRight}{Enter}');

    expect(sentAnswers()).toEqual([{ rowKey: REPOS.key, reply: REPOS.reply, text: 'Skip' }]);
    expect(await screen.findByText('Sending to repos chat: Skip')).toBeInTheDocument();
    expect(headline()).toHaveTextContent('One thing needs you.');
    expect(rowButton(SHOP.title)).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveFocus();
    expect(preload.setPending).toHaveBeenLastCalledWith(true);
  });

  it('sends typed words to the open question, and keeps each question’s words apart', async () => {
    const user = await openPanel();
    await user.keyboard('after lunch{ArrowDown}');
    expect(box()).toHaveValue('');
    await user.keyboard('{ArrowUp}{Enter}');

    expect(sentAnswers()).toEqual([{ rowKey: SHOP.key, reply: SHOP.reply, text: 'after lunch' }]);
  });

  it('hides on Escape and opens the chat with the modifier and Enter', async () => {
    const user = await openPanel();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(calls).toEqual([['brief.openTarget', SHOP.target]]);
    expect(preload.hide).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(preload.hide).toHaveBeenCalledTimes(2);
  });

  it('takes an answer back with Undo, words and all', async () => {
    const user = await openPanel();
    await user.keyboard('after lunch{Enter}');
    await user.click(await screen.findByRole('button', { name: `Undo: ${SHOP.title}` }));

    await waitFor(() => expect(box()).toHaveValue('after lunch'));
    expect(box()).toHaveFocus();
    expect(rowButton(SHOP.title)).toHaveAttribute('aria-expanded', 'true');
    expect(headline()).toHaveTextContent('Two things need you.');
  });

  it('settles once sent, stays in place, and is gone the next time the panel is shown', async () => {
    const user = await openPanel();
    await user.keyboard('{Enter}');
    await screen.findByText('Sending to shop chat: Start it');

    brief = { ...brief, needs: [REPOS] };
    answers = answers.map((held) => ({ ...held, state: 'sent', sendsAt: Date.now() }));
    broadcast(BRIEF_CHANGED);
    expect(await screen.findByText('Sent to shop chat: Start it')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
    await waitFor(() => expect(preload.setPending).toHaveBeenLastCalledWith(false));

    broadcast(BRIEF_SHOWN);
    expect(screen.queryByText('Sent to shop chat: Start it')).toBeNull();
  });

  it('asks again when the same chat has a new question after an answer went out', async () => {
    const user = await openPanel();
    await user.keyboard('{Enter}');
    await screen.findByText('Sending to shop chat: Start it');

    answers = answers.map((held) => ({ ...held, state: 'sent', sendsAt: Date.now() }));
    brief = { ...brief, needs: [{ ...SHOP, title: 'Open it now?', since: Date.now() + 60_000 }] };
    broadcast(BRIEF_CHANGED);

    expect(await screen.findByRole('button', { name: /Open it now/ })).toBeInTheDocument();
  });

  it('puts a refused answer back on its row with the reason and the words', async () => {
    refusal = 'This chat has moved on.';
    const user = await openPanel();
    await user.keyboard('after lunch{Enter}');

    expect(
      await screen.findByText('Not sent. This chat has moved on.', { selector: 'li p' }),
    ).toBeInTheDocument();
    expect(box()).toHaveValue('after lunch');
    expect(rowButton(SHOP.title)).toHaveAttribute('aria-expanded', 'true');
    // Never done in between: the panel would hide with the reason unread.
    expect(preload.setPending.mock.calls).toEqual([[false], [true]]);
  });

  it('never swaps in a newer question while an answer is being typed', async () => {
    const user = await openPanel();
    await user.keyboard('yes');
    const newer = {
      ...SHOP,
      title: 'Delete the shop?',
      reply: { messageId: 'm2', textHash: 'h2' },
    };
    brief = { ...brief, needs: [newer] };
    broadcast(BRIEF_CHANGED);

    await waitFor(() => expect(screen.queryByText(REPOS.title)).toBeNull());
    expect(rowButton(SHOP.title)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(sentAnswers()).toEqual([{ rowKey: SHOP.key, reply: SHOP.reply, text: 'yes' }]);
  });

  it('lists older questions only when asked, without counting them', async () => {
    older = [OLD];
    const user = await openPanel();
    expect(screen.queryByText(OLD.title)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show older questions' }));

    const section = await screen.findByRole('region', { name: 'Older questions' });
    expect(within(section).getByText(OLD.title)).toBeInTheDocument();
    expect(headline()).toHaveTextContent('Two things need you.');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(sentAnswers()).toEqual([{ rowKey: OLD.key, reply: OLD.reply, text: 'Rename it' }]);
  });

  it('drops a question that is not needed', async () => {
    const user = await openPanel();
    await user.click(screen.getByRole('button', { name: 'Not needed' }));

    expect(calls).toEqual([['brief.dismiss', { rowKey: SHOP.key, reply: SHOP.reply }]]);
    expect(box()).toHaveAccessibleName(`Your answer to: ${REPOS.title}`);
  });

  it('only opens Frink for something that cannot be answered here', async () => {
    brief.needs = [MERGE];
    const user = await openPanel();
    expect(box()).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Not needed' })).toBeNull();
    await user.keyboard('{Enter}');

    expect(calls).toEqual([['brief.openTarget', MERGE.target]]);
  });

  it('asks a chat to finish the work it left, and takes that back', async () => {
    brief.needs = [];
    brief.unfinished = [LIMITS];
    const user = await openPanel();
    expect(headline()).toHaveTextContent('You’re clear.');
    expect(screen.getByText(LIMITS.title)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(sentAnswers()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Ask it to finish: limits chat' }));
    expect(sentAnswers()).toEqual([{ rowKey: LIMITS.key, reply: LIMITS.reply, text: FINISH }]);
    await user.click(await screen.findByRole('button', { name: `Undo: ${LIMITS.title}` }));
    expect(
      await screen.findByRole('button', { name: 'Ask it to finish: limits chat' }),
    ).toBeInTheDocument();
    expect(box()).toHaveValue('');
  });

  it('keeps a refused request to finish in view until the panel is shown again', async () => {
    brief.unfinished = [LIMITS];
    refusal = 'This chat has moved on.';
    const user = await openPanel();
    await user.click(screen.getByRole('button', { name: 'Ask it to finish: limits chat' }));

    expect(
      await screen.findByText('Not sent. This chat has moved on.', { selector: 'li p' }),
    ).toBeInTheDocument();
    expect(rowButton(SHOP.title)).toHaveAttribute('aria-expanded', 'true');
    expect(preload.setPending).toHaveBeenLastCalledWith(true);

    answers = answers.map((sent) => ({ ...sent, sendsAt: Date.now() - 1 }));
    broadcast(BRIEF_SHOWN);
    await waitFor(() => expect(preload.setPending).toHaveBeenLastCalledWith(false));
  });

  it('opens the chat that left work, or drops the work as not needed', async () => {
    brief.unfinished = [LIMITS];
    const user = await openPanel();
    await user.click(
      screen.getByRole('button', { name: `Open chat: limits chat, ${LIMITS.title}` }),
    );
    brief = { ...brief, unfinished: [] };
    await user.click(screen.getByRole('button', { name: 'Not needed: limits chat' }));

    expect(calls).toEqual([
      ['brief.openTarget', LIMITS.target],
      ['brief.dismiss', { rowKey: LIMITS.key, reply: LIMITS.reply }],
    ]);
    expect(screen.queryByText(LIMITS.title)).toBeNull();
  });

  it('shows the chat’s own words under a rewritten question', async () => {
    brief.needs = [{ ...SHOP, asked: 'Shall I begin with the shop builder?' }];
    await openPanel();
    expect(screen.getByText('It asked: Shall I begin with the shop builder?')).toBeInTheDocument();
  });

  it('says when nothing needs the person, and what is working', async () => {
    brief.needs = [];
    brief.working = [{ key: 'w', title: 'Import screen', detail: 'Running tests', target: null }];
    await openPanel();

    expect(headline()).toHaveTextContent('You’re clear. One chat is working.');
    expect(screen.getByText('Import screen')).toBeInTheDocument();
  });

  it('offers another try when the chats cannot be read', async () => {
    let broken = true;
    renderWithTrpc(<BriefPanel />, async (op) => {
      if (broken && op.path === 'brief.get') throw new Error('locked');
      return answer(op);
    });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    broken = false;
    await userEvent.setup().click(retry);

    expect(await screen.findByText(SHOP.title)).toBeInTheDocument();
  });
});
