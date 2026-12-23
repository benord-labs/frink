// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TALK_STARTED } from '../../../../../shared/types/talk';
import { VOICE_CHUNK, VOICE_END, type VoiceSettings } from '../../../../../shared/types/voice';
import { FakeAudioContext } from '../../../../lib/test-utils/fake-audio-context';
import { renderWithTrpc } from '../../../../lib/test-utils/render-with-trpc';
import { stopReading, useChatReading } from '../../../../lib/voice/read-aloud';
import { ReadAloudButton } from './ReadAloudButton';
import { ReadAloudPlayer } from './index';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  return installFakeMain();
});

/** What the window asked main to do, in order. */
let asked: { path: string; id: string; text?: string }[] = [];
let settings: VoiceSettings;
/** Settles once a conversation with Frink has let the microphone go. */
let gaveWay: Promise<void>;

function Chat({ subChatId, replies }: { subChatId: string; replies: string[] }): ReactElement {
  const reading = useChatReading(subChatId);
  return (
    <>
      {replies.map((text) => (
        <ReadAloudButton key={text} messageId={text} subChatId={subChatId} text={text} />
      ))}
      <ReadAloudPlayer reading={reading} hasCardAbove={false} />
    </>
  );
}

function renderChat(replies = ['First. Second.', 'Another reply.']) {
  return renderWithTrpc(<Chat subChatId="chat-1" replies={replies} />, main.answer);
}

const press = (name: string, index = 0) =>
  fireEvent.click(screen.getAllByRole('button', { name })[index]);

/** Presses Read aloud and waits until main has been asked for the audio. */
async function read(index = 0): Promise<string> {
  const before = asked.length;
  press('Read aloud', index);
  await waitFor(() =>
    expect(asked.slice(before).some(({ path }) => path === 'voice.speak')).toBe(true),
  );
  return asked.at(-1)?.id ?? '';
}

const speech = (id: string, index: number) =>
  act(() =>
    main.send(VOICE_CHUNK, {
      id,
      index,
      speed: 1,
      sampleRate: 1_000,
      pcm: new Int16Array(2_000).fill(1_000).buffer,
    }),
  );

beforeEach(() => {
  asked = [];
  gaveWay = Promise.resolve();
  settings = { engine: 'local', voices: { system: null, local: null, elevenlabs: null }, speed: 1 };
  main.answer = async ({ path, input }) => {
    if (path === 'voice.settings') return settings;
    if (path === 'talk.giveWay') return gaveWay;
    if (path === 'voice.saveSettings') {
      // SAFETY: the player saves only voice settings.
      return (settings = { ...settings, ...(input as VoiceSettings) });
    }
    // SAFETY: the calls left are speak and stop, which both carry an id.
    asked.push({ path, ...(input as { id: string }) });
  };
  vi.stubGlobal('AudioContext', FakeAudioContext);
});

afterEach(() => {
  cleanup();
  stopReading();
});

describe('reading a reply aloud', () => {
  it('starts with the first sentence, pauses, and leaves once the last has played', async () => {
    renderChat();
    const id = await read();
    expect(screen.getByRole('status')).toHaveTextContent('Getting ready to read');
    speech(id, 0);
    expect(screen.getByRole('status')).toHaveTextContent('Reading aloud');

    press('Pause reading');
    expect(FakeAudioContext.current.state).toBe('suspended');
    press('Carry on reading');
    expect(FakeAudioContext.current.state).toBe('running');

    speech(id, 1);
    act(() => main.send(VOICE_END, { id, error: null }));
    act(() => FakeAudioContext.current.advance(3));
    expect(screen.getByRole('group', { name: 'Read aloud' })).toBeInTheDocument();
    act(() => FakeAudioContext.current.advance(1));
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
  });

  it('stops from the same button, in main too, and ignores audio that arrives late', async () => {
    renderChat();
    const id = await read();
    speech(id, 0);
    press('Stop reading');
    expect(FakeAudioContext.current.state).toBe('closed');
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
    await waitFor(() => expect(asked.at(-1)).toEqual({ path: 'voice.stop', id }));
    speech(id, 1);
    expect(FakeAudioContext.current.heard).toHaveLength(1);
  });

  it('starting another reply stops the first', async () => {
    renderChat();
    const first = await read(0);
    speech(first, 0);
    const firstContext = FakeAudioContext.current;
    const second = await read(0);
    expect(firstContext.state).toBe('closed');
    expect(asked).toContainEqual({ path: 'voice.stop', id: first });
    expect(asked.at(-1)).toEqual({ path: 'voice.speak', id: second, text: 'Another reply.' });
  });

  it('stops when a conversation with Frink begins', async () => {
    renderChat();
    const id = await read();
    speech(id, 0);
    act(() => main.send(TALK_STARTED, {}));
    expect(FakeAudioContext.current.state).toBe('closed');
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
    await waitFor(() => expect(asked.at(-1)).toEqual({ path: 'voice.stop', id }));
  });

  it('stops when the chat is left', async () => {
    const { rerender } = renderChat();
    speech(await read(), 0);
    rerender(<Chat subChatId="chat-2" replies={[]} />);
    expect(FakeAudioContext.current.state).toBe('closed');
  });

  it('says plainly what went wrong, and can be dismissed', async () => {
    renderChat();
    const id = await read();
    act(() => main.send(VOICE_END, { id, error: 'Your ElevenLabs credits are used up.' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Your ElevenLabs credits are used up.');
    expect(screen.getByRole('button', { name: 'Voice settings' })).toBeInTheDocument();
    press('Dismiss');
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
  });

  it('says so when a reply holds nothing but code', async () => {
    renderChat(['```\nconst a = 1;\n```']);
    press('Read aloud');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is nothing to read aloud');
    expect(asked).toEqual([]);
  });
});

describe("reading with the computer's voices", () => {
  class FakeUtterance {
    onend: (() => void) | null = null;
    onstart: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly text: string) {}
  }
  let spoken: FakeUtterance[];
  const synthesis = {
    getVoices: () => [{ voiceURI: 'ava', name: 'Ava', lang: 'en-GB' }],
    speak: (utterance: FakeUtterance) => {
      spoken.push(utterance);
      utterance.onstart?.();
    },
    cancel: vi.fn(() => spoken.at(-1)?.onerror?.()),
    pause: vi.fn(),
    resume: vi.fn(),
  };

  beforeEach(() => {
    spoken = [];
    settings.engine = 'system';
    vi.stubGlobal('speechSynthesis', synthesis);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  });

  it('hands over one sentence at a time and never asks main', async () => {
    renderChat();
    press('Read aloud');
    await waitFor(() => expect(spoken).toHaveLength(1));
    act(() => spoken[0].onend?.());
    expect(spoken.map(({ text }) => text)).toEqual(['First.', 'Second.']);
    act(() => spoken[1].onend?.());
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
    expect(asked).toEqual([]);
  });

  it('says nothing until a conversation with Frink has let the microphone go', async () => {
    let letGo = () => {};
    gaveWay = new Promise((resolve) => (letGo = resolve));
    renderChat();
    press('Read aloud');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(spoken).toEqual([]);
    letGo();
    await waitFor(() => expect(spoken).toHaveLength(1));
  });

  it('stops without reporting the cut-off sentence as a failure', async () => {
    renderChat();
    press('Read aloud');
    await waitFor(() => expect(spoken).toHaveLength(1));
    press('Stop reading');
    expect(synthesis.cancel).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
