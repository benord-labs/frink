// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Operation } from '@trpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import {
  BRIEF_CHANGED,
  BRIEF_SHOWN,
  type Brief,
  type BriefAnswer,
  type BriefLook,
  type BriefRoute,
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

const LOOK: BriefLook = {
  picture: {
    id: 'p1',
    url: 'data:image/jpeg;base64,AA==',
    reason: null,
    targets: [
      { to: { chatId: 'c1', subChatId: 's1' }, name: 'Login · App', provider: 'claude-code' },
      { to: { chatId: 'c2', subChatId: 's2' }, name: 'Search · App', provider: 'opencode' },
      { to: { projectId: 'app' }, name: 'New chat in App', provider: 'codex' },
    ],
  },
  problem: null,
  sends: [],
};

let brief: Brief;
let older: BriefRow[];
let answers: BriefAnswer[];
/** Why the main process turns the next answer down, if it does. */
let refusal: string | null;
/** How the main process splits the next typed message, once `route` settles. */
let route: Promise<BriefRoute | null>;
let look: BriefLook;
let calls: Array<[string, unknown]>;
let listeners: Array<[string, () => void]>;
const preload = { setPending: vi.fn(), hide: vi.fn(), resize: vi.fn() };

async function answer(op: Operation) {
  if (op.type === 'mutation') calls.push([op.path, op.input]);
  // SAFETY: the panel is typed against the router, so each path carries that procedure's input.
  const input = op.input as { includeOlder: boolean; id: string; rowKey: string; text: string };
  switch (op.path) {
    case 'brief.look':
      return look;
    case 'brief.sendPicture': {
      const sendsAt = Date.now() + 5_000;
      const { id: rowKey, text } = input;
      const sent = { id: 'sent-1', rowKey, chat: 'Login', text, sendsAt };
      look = refusal
        ? { ...look, picture: look.picture && { ...look.picture, reason: refusal } }
        : { ...look, picture: null, sends: [{ ...sent, state: 'held', reason: null }] };
      return null;
    }
    case 'brief.undoPicture':
      look = { ...LOOK, sends: [] };
      return null;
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
    case 'brief.route':
      return route;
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
    recap: null,
  };
  older = [];
  answers = [];
  refusal = null;
  route = Promise.resolve(null);
  look = { picture: null, problem: null, sends: [] };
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

  it('asks for a window that fits text of part-pixel heights, with nothing left to scroll', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return new DOMRect(0, 0, 755, this.tagName === 'MAIN' ? 700.4 : 531.8);
    });
    await openPanel();
    expect(preload.resize).toHaveBeenLastCalledWith(701);
    vi.restoreAllMocks();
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
    expect(screen.queryByRole('button', { name: 'Not needed' })).toBeNull();
    await user.keyboard('{Enter}');

    expect(calls).toEqual([['brief.openTarget', MERGE.target]]);
  });

  it("opens the Bot page for one of the bot's jobs, or puts it aside", async () => {
    const job = row('stockroom', 'Asks the bot to: List the blue phone', [], {
      key: 'bot:j1',
      kind: 'review',
      reply: null,
      target: { view: 'bot' },
    });
    brief.needs = [job];
    const user = await openPanel();
    await user.click(screen.getByRole('button', { name: 'Open in Frink' }));
    await user.click(screen.getByRole('button', { name: 'Not needed' }));

    expect(calls).toEqual([
      ['brief.openTarget', { view: 'bot' }],
      ['brief.dismiss', { rowKey: 'bot:j1', reply: null }],
    ]);
  });

  describe('one message for several chats', () => {
    const TYPED = 'not yet, and yes to the repos';
    const BOTH: BriefRoute = {
      answers: [
        { rowKey: SHOP.key, text: 'not yet' },
        { rowKey: REPOS.key, text: 'yes' },
      ],
      unmatched: '',
      sure: true,
    };
    const SENT = [
      { rowKey: SHOP.key, reply: SHOP.reply, text: 'not yet' },
      { rowKey: REPOS.key, reply: REPOS.reply, text: 'yes' },
    ];

    it('sends each part to its own chat, each with its own Undo', async () => {
      route = Promise.resolve(BOTH);
      const user = await openPanel();
      await user.keyboard(`${TYPED}{Enter}`);

      expect(await screen.findByText('Sending to shop chat: not yet')).toBeInTheDocument();
      expect(screen.getByText('Sending to repos chat: yes')).toBeInTheDocument();
      expect(calls[0]).toEqual([
        'brief.route',
        { text: TYPED, openKey: SHOP.key, rowKeys: [SHOP.key, REPOS.key] },
      ]);
      expect(sentAnswers()).toEqual(SENT);
      expect(box()).toHaveValue('');
      await user.click(await screen.findByRole('button', { name: `Undo: ${REPOS.title}` }));
      expect(await screen.findByRole('button', { name: /Upgrade the other/ })).toBeInTheDocument();
      expect(screen.getByText('Sending to shop chat: not yet')).toBeInTheDocument();
    });

    it('shows a guess first, and keeps the words that fit nowhere once it is sent', async () => {
      const [, repos] = BOTH.answers;
      route = Promise.resolve({ answers: [repos], unmatched: 'book a dentist', sure: false });
      const user = await openPanel();
      await user.keyboard('yes to the repos and book a dentist{Enter}');

      const plan = await screen.findByText(/Press Enter to send/);
      expect(plan).toHaveTextContent('Could not place “book a dentist”, so it will stay below.');
      expect(screen.getByText('repos chat:').parentElement).toHaveTextContent('repos chat: yes');
      expect(sentAnswers()).toEqual([]);

      await user.keyboard('{Enter}');
      expect(sentAnswers()).toEqual([SENT[1]]);
      expect(box()).toHaveValue('book a dentist');
      expect(box()).toHaveAccessibleName(`Your answer to: ${SHOP.title}`);
      expect(screen.getByText(/It is still below/)).toBeInTheDocument();
    });

    it('sends nothing when it cannot tell, then all of it to the open chat on a second Enter', async () => {
      const user = await openPanel();
      await user.keyboard(`${TYPED}{Enter}`);

      expect(await screen.findByText(/Could not tell which chat you meant/)).toHaveTextContent(
        'Press Enter again to send all of it to shop chat.',
      );
      expect(box()).toHaveValue(TYPED);
      expect(sentAnswers()).toEqual([]);
      await user.keyboard('{Enter}');
      expect(sentAnswers()).toEqual([{ rowKey: SHOP.key, reply: SHOP.reply, text: TYPED }]);
    });

    it('drops what it was working out when the words change', async () => {
      let settle: (split: BriefRoute) => void = () => undefined;
      route = new Promise((resolve) => {
        settle = resolve;
      });
      const user = await openPanel();
      await user.keyboard(`${TYPED}{Enter}`);
      expect(await screen.findByText('Working out which chats you mean.')).toBeInTheDocument();
      await user.keyboard(' please');
      await act(async () => settle(BOTH));

      expect(screen.queryByText('Working out which chats you mean.')).toBeNull();
      expect(sentAnswers()).toEqual([]);
      expect(box()).toHaveValue(`${TYPED} please`);
    });

    it('takes a message while the open line can only be opened in Frink', async () => {
      brief.needs = [MERGE, SHOP, REPOS];
      route = Promise.resolve(BOTH);
      const user = await openPanel();
      await user.keyboard(`${TYPED}{Enter}`);
      await screen.findByText('Sending to shop chat: not yet');

      expect(sentAnswers()).toEqual(SENT);
      expect(preload.hide).not.toHaveBeenCalled();
    });
  });

  it('lists what is working when asked, without sending the question to a chat', async () => {
    brief.working = [{ key: 'w', title: 'Import screen', detail: 'Running tests', target: null }];
    const user = await openPanel();
    expect(screen.queryByText('Import screen')).toBeNull();
    await user.keyboard('what’s running?{Enter}');

    expect(await screen.findByText('Import screen')).toBeInTheDocument();
    expect(box()).toHaveValue('');
    expect(calls).toEqual([]);
    broadcast(BRIEF_SHOWN);
    expect(screen.queryByText('Import screen')).toBeNull();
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

  describe('a picture of the screen', () => {
    async function openPicture() {
      look = LOOK;
      renderWithTrpc(<BriefPanel />, answer);
      await screen.findByRole('heading', { level: 1, name: /want to ask/ });
      return userEvent.setup();
    }
    const to = () => screen.getByRole('combobox', { name: 'To' });

    it('offers the row the person chose, and no row they did not choose', async () => {
      const user = await openPanel();
      await user.click(screen.getByRole('button', { name: 'Show it my screen' }));
      await user.keyboard('{ArrowDown}');
      await user.click(screen.getByRole('button', { name: 'Show it my screen' }));
      broadcast(BRIEF_SHOWN);
      await user.click(screen.getByRole('button', { name: 'Show it my screen' }));

      expect(calls.map(([, input]) => input)).toEqual([
        { subChatId: null },
        { subChatId: 'repos' },
        { subChatId: null },
      ]);
    });

    it('goes with the typed words to the chosen chat, and Undo gives all of it back', async () => {
      const user = await openPicture();
      expect(screen.queryByText(SHOP.title)).toBeNull();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      await user.selectOptions(to(), 'Search · App');
      expect(screen.getByText(/OpenCode can see pictures only with some/)).toBeInTheDocument();
      await user.click(box());
      await user.keyboard('why is this failing?{Enter}');

      const search = { chatId: 'c2', subChatId: 's2' };
      const sent = { id: 'p1', text: 'why is this failing?', to: search };
      expect(calls).toEqual([['brief.sendPicture', sent]]);
      expect(await screen.findByText(/^Sending to Login: why is this/)).toBeInTheDocument();
      expect(await screen.findByText(SHOP.title)).toBeInTheDocument();
      expect(preload.setPending).toHaveBeenLastCalledWith(true);

      await user.keyboard('{Control>}z{/Control}');
      await waitFor(() => expect(box()).toHaveValue('why is this failing?'));
      expect(calls.at(-1)).toEqual(['brief.undoPicture', { id: 'sent-1' }]);
      expect(to()).toHaveValue('s2');
    });

    it('stays with its words when the chat refuses it', async () => {
      refusal = 'This chat is still working.';
      const user = await openPicture();
      await user.keyboard('look{Enter}');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Not sent. This chat is still working.',
      );
      expect(box()).toHaveValue('look');
      expect(screen.getByRole('img', { name: 'Your screen' })).toBeInTheDocument();
    });

    it('keeps only the part inside a dragged box, and Escape makes it small again first', async () => {
      const user = await openPicture();
      await user.click(screen.getByRole('button', { name: 'Make the picture larger' }));
      const large = screen.getByTestId('look-picture');
      large.setPointerCapture = vi.fn();
      large.getBoundingClientRect = () => new DOMRect(100, 50, 400, 200);
      fireEvent.pointerDown(large, { clientX: 200, clientY: 100 });
      fireEvent.pointerMove(large, { clientX: 400, clientY: 900 });
      fireEvent.pointerUp(large);
      const area = { x: 0.25, y: 0.25, width: 0.5, height: 0.75 };
      const cropped = ['brief.cropPicture', { id: 'p1', ...area }];
      await waitFor(() => expect(calls).toEqual([cropped]));

      fireEvent.pointerDown(large, { clientX: 200, clientY: 100 });
      fireEvent.pointerMove(large, { clientX: 202, clientY: 101 });
      fireEvent.pointerUp(large);

      box().focus();
      await user.keyboard('{Escape}');
      expect(calls).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Make the picture larger' })).toBeInTheDocument();
      expect(preload.hide).not.toHaveBeenCalled();
    });

    it('says when macOS has not allowed it, with the way to allow it', async () => {
      look = { ...look, problem: 'permission' };
      const user = await openPanel();
      expect(await screen.findByRole('alert')).toHaveTextContent('You may need to restart Frink');
      await user.click(screen.getByRole('button', { name: 'Open System Settings' }));
      expect(calls).toEqual([['brief.openScreenSettings', undefined]]);
    });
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
