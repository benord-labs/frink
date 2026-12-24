// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FakeAudioContext } from '@/lib/test-utils/fake-audio-context';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { stopReading } from '@/lib/voice/read-aloud';
import {
  BRIEF_CHANGED,
  BRIEF_HIDDEN,
  BRIEF_SHOWN,
  type Brief,
  type BriefRow,
} from '../../../../../shared/types/brief';
import { splitSentences } from '../../../../../shared/lib/voice';
import type { RecapLine } from '../../../../../shared/types/brief/recap';
import { VOICE_CHUNK, VOICE_END } from '../../../../../shared/types/voice';
import { BriefPanel } from '..';
import { BriefWindow } from '../../BriefWindow';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  return installFakeMain();
});

const line = (id: string, kind: RecapLine['kind'], text: string): RecapLine => ({
  key: `recap:${id}`,
  kind,
  text,
  chat: `${id} chat`,
  target: { chatId: id, subChatId: `${id}-1`, messageId: `${id}-m` },
});
const LINES = [
  line('login', 'done', 'People can sign in again.'),
  line('backup', 'problem', 'Last night was not saved.'),
  { ...line('backup', 'done', 'The alert works.'), key: 'recap:backup:1' },
];
const ASK: BriefRow = {
  key: 'ask:shop',
  kind: 'ask',
  chatId: 'shop',
  subChatId: 'shop-1',
  chat: 'shop chat',
  project: null,
  title: 'Start the shop?',
  why: null,
  options: [],
  since: Date.now(),
  reply: null,
  target: { chatId: 'shop' },
};

let brief: Brief;
let calls: { path: string; text?: string; messageId?: string; view?: string }[];
let speakId: string;
const preload = { setPending: vi.fn(), hide: vi.fn(), resize: vi.fn() };

beforeEach(() => {
  calls = [];
  speakId = '';
  brief = {
    needs: [],
    older: [],
    working: [],
    finished: [],
    unfinished: [],
    quiet: [],
    writing: false,
    recap: { id: 'r', awayFrom: 1, lines: LINES, writing: false },
  };
  vi.stubGlobal('AudioContext', FakeAudioContext);
  Object.assign(window.desktopApi, { brief: preload });
  Element.prototype.scrollIntoView = vi.fn();
  vi.clearAllMocks();
  main.answer = async ({ path, input }) => {
    // SAFETY: only the fields these tests look at are read.
    const sent = input as { id?: string; text?: string; messageId?: string } | undefined;
    if (path !== 'brief.get') calls.push({ path, ...sent });
    if (path === 'voice.speak') speakId = sent?.id ?? '';
    if (path === 'brief.get') return brief;
    if (path === 'brief.answers') return [];
    if (path === 'brief.look') return { picture: null, problem: null, sends: [] };
    if (path === 'voice.settings') {
      const voices = { system: null, local: null, elevenlabs: null };
      return { engine: 'local', voices, speed: 1 };
    }
    return null;
  };
});

afterEach(() => {
  act(stopReading);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openPanel() {
  renderWithTrpc(<BriefPanel />, main.answer);
  await screen.findByRole('heading', { level: 1, name: /waiting|need|clear/ });
  return userEvent.setup();
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const made = (path: string) => calls.filter((call) => call.path === path);
const playing = () => screen.queryAllByRole('listitem', { current: true });

async function play(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button('Play'));
  await waitFor(() => expect(speakId).not.toBe(''));
}
/** Sends the voice's audio for one sentence, one second long. */
const speak = (index: number) =>
  act(() => {
    const pcm = new Int16Array(1_000).fill(1_000).buffer;
    main.send(VOICE_CHUNK, { id: speakId, index, speed: 1, sampleRate: 1_000, pcm });
  });

it('says how each chat turned out, problems first, and opens one at its reply', async () => {
  // Read already, so it is listed but not counted as news.
  brief.finished = [{ key: 'done:x', title: 'Later', detail: 'All good', target: null }];
  const user = await openPanel();

  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Nothing is waiting for you. One finished and one hit a problem while you were away.',
  );
  const sections = screen.getAllByRole('region').map((section) => section.textContent);
  expect(sections).toEqual([
    'Hit a problemLast night was not saved.backup chat',
    'DonePeople can sign in again.login chatThe alert works.backup chat',
    'FinishedLaterAll good',
  ]);
  await user.click(button(/People can sign in/));
  expect(made('brief.openTarget')).toEqual([
    expect.objectContaining({ chatId: 'login', messageId: 'login-m' }),
  ]);
});

it('reads it aloud, marking the row being heard and staying open until it ends', async () => {
  brief.needs = [ASK];
  const user = await openPanel();
  await play(user);
  expect(made('voice.speak')[0]?.text).toContain('shop chat: Start the shop?');

  // Two sentences of headline, then the question and the problem, each after its heading.
  for (const index of [0, 1, 2, 3, 4, 5]) speak(index);
  expect(playing()).toEqual([]);
  expect(preload.setPending).toHaveBeenLastCalledWith(true);
  act(() => FakeAudioContext.current.advance(2.5));
  expect(playing()).toHaveLength(1);
  expect(playing()[0]).toHaveTextContent('Start the shop?');
  act(() => FakeAudioContext.current.advance(2));
  expect(playing()[0]).toHaveTextContent('Last night was not saved.');
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
    block: 'nearest',
    behavior: 'smooth',
  });

  await user.click(button('Pause'));
  expect(button('Play')).toBeEnabled();
  await user.click(button('Play'));
  act(() => {
    main.send(VOICE_END, { id: speakId, error: null });
    FakeAudioContext.current.advance(9);
  });
  await waitFor(() => expect(playing()).toEqual([]));
  expect(preload.setPending).toHaveBeenLastCalledWith(false);
});

it('keeps the mark in step with the voice when a line names a file', async () => {
  const lines = [
    line('login', 'done', 'Fixed it. src/main/login.ts'),
    line('page', 'done', 'It is faster.'),
  ];
  brief.recap = { id: 'r', awayFrom: 1, lines, writing: false };
  const user = await openPanel();
  await play(user);
  const spoken = splitSentences(made('voice.speak')[0]?.text ?? '');
  speak(spoken.indexOf('page chat: It is faster.'));
  expect(playing()[0]).toHaveTextContent('It is faster.');
});

it('stops the voice on Escape before it closes, and when the panel is hidden', async () => {
  const user = await openPanel();
  await play(user);
  speak(0);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('button', { name: 'Stop reading' })).not.toBeInTheDocument();
  expect(preload.hide).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  expect(preload.hide).toHaveBeenCalledOnce();

  await play(user);
  speak(0);
  act(() => main.send(BRIEF_HIDDEN, { id: '', error: null }));
  expect(FakeAudioContext.current.state).toBe('closed');
});

it('stops the voice when the panel turns to Talk, and does not start again on the way back', async () => {
  renderWithTrpc(<BriefWindow />, main.answer);
  await screen.findByRole('button', { name: 'Play' });
  await play(userEvent.setup());
  speak(0);
  expect(FakeAudioContext.current.state).not.toBe('closed');
  act(() => main.send(BRIEF_SHOWN, { view: 'talk' }));
  expect(await screen.findByRole('main', { name: 'Talk to Frink' })).toBeInTheDocument();
  expect(FakeAudioContext.current.state).toBe('closed');
  act(() => main.send(BRIEF_SHOWN, { view: 'brief' }));
  expect(await screen.findByRole('button', { name: 'Play' })).toBeEnabled();
  expect(made('voice.speak')).toHaveLength(1);
});

it('takes turns with Frink’s other windows, so two voices never talk at once', async () => {
  const user = await openPanel();
  await play(user);
  speak(0);
  // What a browser tells every window but the one that wrote it.
  const [key] = Object.keys(localStorage).filter((name) => localStorage.getItem(name) === speakId);
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key })));
  expect(FakeAudioContext.current.state).toBe('closed');
  expect(button('Play')).toBeEnabled();
});

it('keeps the keyboard on Play while the voice gets ready', async () => {
  const user = await openPanel();
  await play(user);
  expect(button('Getting ready')).toHaveFocus();
  await user.keyboard(' ');
  speak(0);
  expect(button('Pause')).toHaveFocus();
  await user.keyboard(' ');
  expect(button('Play')).toHaveFocus();
  expect(screen.getByRole('textbox')).toHaveValue('');
});

it('says what is wrong when there is no voice to read with, and leads to where to get one', async () => {
  const user = await openPanel();
  await play(user);
  const error = 'Frink’s voice is free and downloads once. Get it in Settings, Voice.';
  act(() => main.send(VOICE_END, { id: speakId, error }));
  expect(screen.getByRole('alert')).toHaveTextContent(error);
  expect(button('Play')).toBeEnabled();
  await user.click(button('Voice settings'));
  expect(made('brief.openTarget')).toEqual([expect.objectContaining({ view: 'voice-settings' })]);
});

it('catches up when asked by button or in words, never sending those words to a chat', async () => {
  brief = { ...brief, recap: null, needs: [ASK] };
  const user = await openPanel();
  await user.click(button('Catch me up'));
  expect(await screen.findByText('Nothing new since you last looked.')).toBeVisible();
  const quiet = brief;
  brief = { ...brief, recap: { id: 'r', awayFrom: 1, lines: LINES, writing: false } };
  act(() => main.send(BRIEF_CHANGED, { id: '', error: null }));
  await waitFor(() => expect(screen.queryByText(/^Nothing new/)).not.toBeInTheDocument());
  brief = quiet;

  await user.click(screen.getByRole('textbox'));
  await user.keyboard('What did I miss?{Enter}');
  await waitFor(() => expect(made('brief.catchUp')).toHaveLength(2));
  expect(made('brief.answer')).toEqual([]);
  expect(screen.getByRole('textbox')).toHaveValue('');

  // A fair question to the chat whose row is open.
  await user.keyboard('What happened?{Enter}');
  await waitFor(() => expect(made('brief.answer')).toMatchObject([{ text: 'What happened?' }]));
  expect(made('brief.catchUp')).toHaveLength(2);
});

it('waits to be played until it is written, then tells a screen reader it is ready', async () => {
  brief.recap = { id: 'r', awayFrom: null, lines: LINES, writing: true };
  await openPanel();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('since you last looked');
  expect(screen.getByText('Catching up')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
  expect(screen.queryByText('Your catch-up is ready.')).not.toBeInTheDocument();

  brief = { ...brief, recap: { id: 'r', awayFrom: null, lines: LINES, writing: false } };
  act(() => main.send(BRIEF_CHANGED, { id: '', error: null }));
  expect(await screen.findByText('Your catch-up is ready.')).toBeInTheDocument();
  expect(button('Play')).toBeEnabled();
});

it('counts as seen only once it is written, its end is on screen a while, and the person does something', async () => {
  let scrollEnd = (_isOnScreen: boolean) => {};
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
        scrollEnd = (isIntersecting) => report([{ isIntersecting }]);
      }
      observe = () => scrollEnd(false);
      disconnect = () => {};
    },
  );
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  const moveLater = () => {
    vi.setSystemTime(Date.now() + 2_000);
    fireEvent.pointerMove(window);
  };
  const recap = { id: 'r', awayFrom: null, lines: LINES, writing: true };
  brief.recap = recap;
  await openPanel();
  moveLater();
  brief = { ...brief, recap: { ...recap, writing: false } };
  act(() => main.send(BRIEF_CHANGED, { id: '', error: null }));
  await screen.findByText('Your catch-up is ready.');
  moveLater();
  scrollEnd(true);
  fireEvent.pointerMove(window);
  expect(made('brief.recapSeen')).toEqual([]);

  moveLater();
  await waitFor(() =>
    expect(made('brief.recapSeen')).toEqual([{ path: 'brief.recapSeen', id: 'r' }]),
  );
});

it('says it could not catch up until a newer catch-up is there', async () => {
  const old = brief.recap;
  const { answer } = main;
  main.answer = async (op) => {
    if (op.path === 'brief.catchUp') throw new Error('database is locked');
    return answer(op);
  };
  const user = await openPanel();
  const show = async (recap: Brief['recap'], text: string) => {
    brief = { ...brief, recap };
    act(() => main.send(BRIEF_CHANGED, { id: '', error: null }));
    await screen.findByText(text);
  };
  await user.keyboard('Catch me up{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not catch you up. Try again.');

  // Its own unfinished recap gives way to the one before, which is not news.
  await show({ id: 'failed', awayFrom: null, lines: LINES, writing: true }, 'Catching up');
  await show(old, 'Your catch-up is ready.');
  expect(screen.getByRole('alert')).toBeVisible();

  const lines = [line('shop', 'done', 'The shop is open.')];
  await show({ id: 'newer', awayFrom: 1, lines, writing: false }, 'The shop is open.');
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
