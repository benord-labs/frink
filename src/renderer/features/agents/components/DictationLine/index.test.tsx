// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadState } from '../../../../../shared/types/voice';
import {
  type Heard,
  LISTENING_HEARD,
  type ListeningStart,
} from '../../../../../shared/types/voice/listening';
import {
  installFakeMicrophone,
  installFakeTyping,
} from '../../../../lib/test-utils/fake-microphone';
import { renderWithTrpc } from '../../../../lib/test-utils/render-with-trpc';
import { useAfterWords } from '../../../../lib/voice/dictation/dictation';
import { stopReading } from '../../../../lib/voice/read-aloud';
import { ReadAloudButton } from '../../ui/ReadAloudPlayer/ReadAloudButton';
import { DictationButton } from '../DictationButton';
import { DictationLine } from './index';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

const SIZE = 966_934_251;
let microphone: ReturnType<typeof installFakeMicrophone>;
let download: DownloadState;
let started: ListeningStart;
let asked: { path: string; id?: string }[];

function Composer({ name = 'chat', onSend = () => {} }: { name?: string; onSend?: () => void }) {
  const send = useAfterWords(name, onSend);
  return (
    <section aria-label={name}>
      <div
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        tabIndex={0}
        aria-label={name}
        data-chat-input="true"
      />
      <DictationLine composer={name} />
      <DictationButton composer={name} />
      <button type="button" onClick={send}>
        Send
      </button>
    </section>
  );
}

const paths = () => asked.map(({ path }) => path);
const box = () => screen.getByRole('textbox', { name: 'chat' });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

/** What the listening model heard in the newest session. */
const hear = (...events: Heard[]) =>
  act(() => {
    const id = asked.findLast(({ path }) => path === 'listening.start')?.id ?? '';
    for (const heard of events) main.send(LISTENING_HEARD, { id, heard });
  });

/** Does `action`, and returns what makes this window see it as done in another one. */
function inAnotherWindow(action: () => void): () => void {
  localStorage.clear();
  action();
  const keys = Object.keys(localStorage);
  return () =>
    act(() => {
      for (const key of keys) window.dispatchEvent(new StorageEvent('storage', { key }));
    });
}

const reply = <ReadAloudButton messageId="reply" subChatId="chat" text="Hello." />;
const chord = { key: 's', code: 'KeyS', shiftKey: true, ctrlKey: true };

async function dictate(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
  await screen.findByText('Getting ready. You can start talking.');
  hear({ kind: 'opened' });
  expect(screen.getByRole('status')).toHaveTextContent('Listening. Esc to stop.');
}

beforeEach(() => {
  microphone = installFakeMicrophone();
  installFakeTyping();
  download = { kind: 'ready', size: SIZE };
  started = 'started';
  asked = [];
  main.audio.length = 0;
  main.answer = async ({ path, input }) => {
    // SAFETY: every call these components make carries a session id or nothing.
    asked.push({ path, id: (input as { id: string } | undefined)?.id });
    // A reading that stays at "getting ready" is enough here, and makes no sound.
    if (path === 'voice.settings') return new Promise(() => {});
    if (path === 'listening.start') return started;
    // A click handed on as the input would never reach main.
    if (path === 'listening.download' && input === undefined)
      download = { kind: 'downloading', received: 0, size: SIZE };
    if (path === 'listening.cancelDownload') download = { kind: 'missing', size: SIZE };
    return path.startsWith('listening.') ? download : undefined;
  };
});

afterEach(() => {
  cleanup();
  stopReading();
  vi.useRealTimers();
});

describe('dictation', () => {
  it('writes what is said into the message and lets the microphone go', async () => {
    renderWithTrpc(<Composer />, main.answer);
    await dictate();
    act(() => microphone.hear());
    expect(main.audio).toEqual([{ id: asked.at(-1)?.id, samples: expect.any(Float32Array) }]);
    hear({ kind: 'speech' }, { kind: 'live', text: 'tell the' });
    expect(box()).toHaveTextContent('tell the');
    const written = (text: string) => screen.queryByText(text, { selector: '[aria-live]' });

    press('Stop dictating');
    expect(screen.getByRole('status')).toHaveTextContent('Writing down the last words.');
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    expect(microphone.stop).toHaveBeenCalled();
    hear({ kind: 'final', text: 'Tell the docs chat yes.', more: false });
    // A screen reader saying it now could be heard by the microphone.
    expect(written('Tell the docs chat yes.')).toBeNull();
    hear({ kind: 'closed' });
    expect(box()).toHaveTextContent('Tell the docs chat yes.');
    expect(screen.queryByRole('status')).toBeNull();
    expect(written('Tell the docs chat yes.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeVisible();
  });

  it('sends once, after the last words', async () => {
    const onSend = vi.fn(() => box().textContent);
    renderWithTrpc(<Composer onSend={onSend} />, main.answer);
    await dictate();
    press('Send');
    press('Send');
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    expect(onSend).not.toHaveBeenCalled();
    hear({ kind: 'final', text: 'Ship it.', more: false }, { kind: 'closed' });
    expect(onSend).toHaveBeenCalledOnce();
    expect(onSend).toHaveReturnedWith('Ship it.');
  });

  it('says that a message was not sent when its chat is left before the last words', async () => {
    const onSend = vi.fn();
    const { rerender } = renderWithTrpc(
      <>
        <Toaster />
        <Composer onSend={onSend} />
      </>,
      main.answer,
    );
    await dictate();
    press('Send');
    rerender(<Toaster />);
    expect(await screen.findByText(/^Your message was not sent\./)).toBeVisible();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('lets the microphone go when a page covers the chat, but still sends what was on its way', async () => {
    const onSend = vi.fn();
    const composer = <Composer onSend={onSend} />;
    const covered = (
      <>
        {composer}
        <div data-agents-destination="settings" />
      </>
    );
    const { rerender } = renderWithTrpc(<>{composer}</>, main.answer);
    await dictate();
    press('Send');
    rerender(covered);
    act(() => microphone.hear());
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    hear({ kind: 'closed' });
    expect(onSend).toHaveBeenCalledOnce();

    rerender(<>{composer}</>);
    await dictate();
    microphone.stop.mockClear();
    rerender(covered);
    act(() => microphone.hear());
    expect(microphone.stop).toHaveBeenCalled();
    expect(paths()).toContain('listening.cancel');
  });

  it('writes at the end of the message, ready to send, when the chat itself had focus', async () => {
    renderWithTrpc(
      <>
        <div tabIndex={-1} data-testid="transcript" />
        <Composer />
      </>,
      main.answer,
    );
    box().textContent = 'First,';
    screen.getByTestId('transcript').focus();
    await dictate();
    expect(box()).toHaveFocus();
    hear({ kind: 'live', text: 'tell the' });
    expect(box()).toHaveTextContent('First, tell the');
  });

  it('takes a word away again when it turns out that nobody spoke', async () => {
    renderWithTrpc(<Composer />, main.answer);
    box().textContent = 'Ship it.';
    await dictate();
    hear({ kind: 'speech' }, { kind: 'live', text: 'Oh' });
    expect(box().textContent).toBe('Ship it. Oh');
    hear({ kind: 'quiet' });
    expect(box().textContent).toBe('Ship it.');
    hear({ kind: 'speech' }, { kind: 'final', text: 'Now.', more: false });
    expect(box().textContent).toBe('Ship it. Now.');
  });

  it('sends another chat’s message at once', async () => {
    const onSend = vi.fn();
    renderWithTrpc(
      <>
        <Composer />
        <Composer name="other" onSend={onSend} />
      </>,
      main.answer,
    );
    fireEvent.click((await screen.findAllByRole('button', { name: 'Dictate' }))[0]);
    await screen.findByText(/Getting ready/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Send' })[1]);
    expect(onSend).toHaveBeenCalledOnce();
    expect(paths()).not.toContain('listening.finish');
  });

  it('ends on Esc without the key reaching anything that would stop the agent', async () => {
    const stopAgent = vi.fn();
    window.addEventListener('keydown', stopAgent);
    renderWithTrpc(
      <>
        <Composer />
        <input aria-label="Search" />
      </>,
      main.answer,
    );
    await dictate();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Escape' });
    expect(stopAgent).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Listening');

    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(stopAgent).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Writing down the last words.');

    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(stopAgent).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', stopAgent);
  });

  it('lets go of a microphone that opens after the chat was left', async () => {
    let allow = () => {};
    const waiting = new Promise<void>((resolve) => (allow = resolve));
    const stream = await microphone.getUserMedia();
    microphone.getUserMedia.mockImplementation(() => waiting.then(() => stream));
    const { unmount } = renderWithTrpc(<Composer />, main.answer);
    fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
    await waitFor(() => expect(microphone.getUserMedia).toHaveBeenCalledTimes(2));
    unmount();
    expect(paths()).toContain('listening.cancel');
    allow();
    await waitFor(() => expect(microphone.stop).toHaveBeenCalled());
  });

  it('offers the download, follows it, and leaves the microphone off when it is ready', async () => {
    download = { kind: 'missing', size: SIZE };
    started = 'download';
    const { rerender } = renderWithTrpc(<Composer />, main.answer);
    fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
    expect(await screen.findByText(/needs one download of 967 MB\./)).toBeVisible();
    press('Not now');
    expect(screen.queryByText(/needs one download/)).toBeNull();

    press('Dictate');
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    const progress = await screen.findByRole('progressbar', { name: 'Dictation download' });
    expect(progress).toHaveTextContent('Downloading: 0 MB of 967 MB');
    download = { kind: 'downloading', received: SIZE / 2, size: SIZE };
    await waitFor(() => expect(progress).toHaveAttribute('aria-valuenow', '50'));
    download = { kind: 'ready', size: SIZE };
    expect(await screen.findByText('Ready. Press the microphone and talk.')).toBeVisible();
    // It takes minutes, so people leave and come back.
    rerender(<p>Another chat</p>);
    rerender(<Composer />);
    expect(screen.getByText('Ready. Press the microphone and talk.')).toBeVisible();
    expect(microphone.getUserMedia).not.toHaveBeenCalled();
  });

  it('says how to allow the microphone, and opens the page for it', async () => {
    started = 'blocked';
    renderWithTrpc(<Composer />, main.answer);
    fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not allowed to use the microphone');
    press(/^Open .*Settings$/);
    await waitFor(() => expect(paths()).toContain('listening.openMicrophoneSettings'));
    press('Dismiss');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [
      'none can be used',
      () => microphone.getUserMedia.mockRejectedValue(new Error('NotFoundError')),
    ],
    ['it is unplugged while it opens', () => microphone.unplug()],
  ])('says so when %s', async (_name, breakIt) => {
    breakIt();
    renderWithTrpc(<Composer />, main.answer);
    fireEvent.click(await screen.findByRole('button', { name: 'Dictate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check that one is connected');
    expect(paths()).toContain('listening.cancel');
  });

  it('keeps the words and says why when the microphone is unplugged', async () => {
    renderWithTrpc(<Composer />, main.answer);
    await dictate();
    hear({ kind: 'live', text: 'half a' });
    act(() => microphone.unplug());
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    hear({ kind: 'closed' });
    expect(screen.getByRole('alert')).toHaveTextContent('The microphone was disconnected.');
    expect(box()).toHaveTextContent('half a');
    press('Send');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the words, and does not send them, when listening breaks', async () => {
    const onSend = vi.fn();
    renderWithTrpc(<Composer onSend={onSend} />, main.answer);
    await dictate();
    hear({ kind: 'live', text: 'half a' });
    press('Send');
    hear({ kind: 'failed', reason: 'Listening stopped.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Your words are still here.');
    expect(box()).toHaveTextContent('half a');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('stops by itself after a minute with nothing said', async () => {
    renderWithTrpc(<Composer />, main.answer);
    await dictate();
    const minute = () => act(() => Array.from({ length: 374 }).forEach(() => microphone.hear()));
    minute();
    hear({ kind: 'speech' }, { kind: 'quiet' });
    minute();
    // On a slow computer a long stretch of speech sends nothing else.
    hear({ kind: 'final', text: 'One long thought', more: true });
    minute();
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    act(() => microphone.hear());
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    hear({ kind: 'closed' });
    expect(screen.getByText('Stopped listening after a minute of quiet.')).toBeVisible();
  });

  it('starts and stops from the keyboard', async () => {
    renderWithTrpc(<Composer />, main.answer);
    await screen.findByRole('button', { name: 'Dictate' });
    fireEvent.keyDown(box(), chord);
    await screen.findByText(/Getting ready/);
    fireEvent.keyDown(box(), { ...chord, repeat: true });
    expect(screen.getByRole('status')).toHaveTextContent('Getting ready');
    fireEvent.keyDown(box(), chord);
    expect(screen.getByRole('status')).toHaveTextContent('Writing down the last words.');
  });

  it('does nothing for the shortcut while the cursor is in another text box', async () => {
    renderWithTrpc(
      <>
        <Composer />
        <input aria-label="Follow-up" />
      </>,
      main.answer,
    );
    await screen.findByRole('button', { name: 'Dictate' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Follow-up' }), chord);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeVisible();
    expect(paths()).not.toContain('listening.start');
  });

  it('ends, keeping the words, when the cursor moves to another text box', async () => {
    renderWithTrpc(
      <>
        <Composer />
        <input type="checkbox" aria-label="Option" />
        {/* A side panel keeps this event from everything around it. */}
        <div onFocus={(event) => event.stopPropagation()}>
          <input aria-label="Follow-up" />
        </div>
      </>,
      main.answer,
    );
    await dictate();
    hear({ kind: 'live', text: 'half a' });
    act(() => screen.getByRole('checkbox').focus());
    expect(screen.getByRole('status')).toHaveTextContent('Listening');

    const followUp = screen.getByRole('textbox', { name: 'Follow-up' });
    act(() => followUp.focus());
    expect(screen.getByRole('status')).toHaveTextContent('Writing down the last words.');
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    hear({ kind: 'final', text: 'Half a thought.', more: false }, { kind: 'closed' });
    expect(box()).toHaveTextContent('Half a thought.');
    expect(followUp).toHaveFocus();
    expect(followUp).toHaveValue('');
  });

  it('brings the cursor along when its button is pressed from another text box', async () => {
    renderWithTrpc(
      <>
        <Composer />
        <input aria-label="Follow-up" />
      </>,
      main.answer,
    );
    act(() => screen.getByRole('textbox', { name: 'Follow-up' }).focus());
    await dictate();
    expect(box()).toHaveFocus();
  });

  it('stops a voice reading aloud, in this window and in every other', async () => {
    renderWithTrpc(
      <>
        {reply}
        <Composer />
      </>,
      main.answer,
    );
    await screen.findByRole('button', { name: 'Dictate' });
    press('Read aloud');
    const dictated = inAnotherWindow(() => press('Dictate'));
    expect(screen.getByRole('button', { name: 'Read aloud' })).toBeVisible();

    await screen.findByText(/Getting ready/);
    press('Read aloud');
    expect(screen.getByRole('button', { name: 'Stop reading' })).toBeVisible();
    dictated();
    expect(screen.getByRole('button', { name: 'Read aloud' })).toBeVisible();
  });

  it.each([
    ['this window', () => () => press('Read aloud')],
    ['another window', () => inAnotherWindow(() => press('Read aloud'))],
  ])('ends, keeping the words, when a voice starts reading in %s', async (_where, prepare) => {
    renderWithTrpc(
      <>
        {reply}
        <Composer />
      </>,
      main.answer,
    );
    await screen.findByRole('button', { name: 'Dictate' });
    const read = prepare();
    await dictate();
    hear({ kind: 'live', text: 'half a' });
    read();
    // At once, so that the voice is not written down.
    expect(microphone.stop).toHaveBeenCalled();
    await waitFor(() => expect(paths()).toContain('listening.finish'));
    hear({ kind: 'final', text: 'Half a thought.', more: false }, { kind: 'closed' });
    expect(box()).toHaveTextContent('Half a thought.');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('offers nothing on a computer that cannot run it', async () => {
    download = { kind: 'unsupported', reason: 'x' };
    renderWithTrpc(<Composer />, main.answer);
    await waitFor(() => expect(paths()).toContain('listening.state'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Dictate' })).toBeNull());
    fireEvent.keyDown(box(), chord);
    expect(paths()).not.toContain('listening.start');
  });
});
