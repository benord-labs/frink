// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext } from '@/lib/test-utils/fake-audio-context';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import {
  LOCAL_VOICE_CHANGED,
  type DownloadState,
  type VoiceEngine,
  type VoiceSettings,
} from '../../../../../shared/types/voice';
import { VoiceSettingsTab } from './index';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

const SIZE = 225_000_000;
let settings: VoiceSettings;
let localVoice: DownloadState;
let dictation: DownloadState;
let savedKey: string | null;
let asked: string[];

function renderTab(engine: VoiceEngine) {
  settings = { engine, voices: { system: null, local: null, elevenlabs: null }, speed: 1 };
  return renderWithTrpc(<VoiceSettingsTab />, main.answer);
}

/** Main's download moves on. */
const localVoiceIs = (state: DownloadState) =>
  act(() => {
    localVoice = state;
    main.send(LOCAL_VOICE_CHANGED, state);
  });

beforeEach(() => {
  asked = [];
  savedKey = null;
  localVoice = { kind: 'missing', size: SIZE };
  dictation = { kind: 'unsupported', reason: 'No dictation here.' };
  vi.stubGlobal('AudioContext', FakeAudioContext);
  main.answer = async ({ path, input }) => {
    asked.push(path);
    switch (path) {
      case 'voice.settings':
        return settings;
      case 'voice.saveSettings':
        // SAFETY: the tab saves only voice settings.
        return (settings = { ...settings, ...(input as Partial<VoiceSettings>) });
      case 'voice.voices':
        return [{ id: 'bf_emma', name: 'Emma', detail: 'British English, female' }];
      case 'voice.localState':
        return localVoice;
      case 'listening.state':
        return dictation;
      case 'listening.download':
        return (dictation = { kind: 'ready', size: 967_000_000 });
      case 'listening.remove':
        return (dictation = { kind: 'missing', size: 967_000_000 });
      case 'voice.elevenLabsKey':
        return { saved: savedKey !== null };
      case 'voice.saveElevenLabsKey':
        // SAFETY: this call carries only the key.
        savedKey = (input as { key: string }).key;
        return { saved: true };
      case 'voice.removeElevenLabsKey':
        savedKey = null;
        return { saved: false };
      default:
        return undefined;
    }
  };
});

afterEach(cleanup);

describe('VoiceSettingsTab', () => {
  it('offers the three voices, each with what it costs the person', async () => {
    renderTab('local');
    const natural = await screen.findByRole('radio', { name: 'Natural voice' });
    expect(natural).toBeChecked();
    expect(natural).toHaveAccessibleDescription(
      /one-time download\. The text stays on your computer/,
    );
    const elevenLabs = screen.getByRole('radio', { name: 'ElevenLabs' });
    expect(elevenLabs).toHaveAccessibleDescription(/text you play is sent to them/);

    fireEvent.click(elevenLabs);
    expect(await screen.findByLabelText('ElevenLabs API key')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Play sample' })).toBeNull();
    await waitFor(() => expect(settings.engine).toBe('elevenlabs'));
  });

  it('follows the download to the end, and can cancel, retry and remove', async () => {
    renderTab('local');
    fireEvent.click(await screen.findByRole('button', { name: 'Download 225 MB' }));
    await waitFor(() => expect(asked).toContain('voice.downloadLocal'));

    localVoiceIs({ kind: 'downloading', received: SIZE / 5, size: SIZE });
    const progress = await screen.findByRole('progressbar', { name: 'Natural voice download' });
    expect(progress).toHaveAttribute('aria-valuenow', '20');
    expect(screen.getByText('Downloading: 45 MB of 225 MB')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(asked).toContain('voice.cancelDownload'));

    localVoiceIs({ kind: 'failed', reason: 'The download was damaged.', size: SIZE });
    expect(await screen.findByRole('alert')).toHaveTextContent('The download was damaged.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();

    localVoiceIs({ kind: 'ready', size: SIZE });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(asked).toContain('voice.removeLocal'));
  });

  it('says why this computer cannot use the natural voice, with nothing to download', async () => {
    localVoice = { kind: 'unsupported', reason: 'This computer is too old.' };
    renderTab('local');
    expect(await screen.findByText('This computer is too old.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('saves the ElevenLabs key without ever showing it again', async () => {
    const { container } = renderTab('elevenlabs');
    const field = await screen.findByLabelText('ElevenLabs API key');
    expect(field).toHaveAttribute('type', 'password');
    fireEvent.change(field, { target: { value: 'sk_secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));

    expect(await screen.findByText('Your key is saved on this computer.')).toBeVisible();
    expect(savedKey).toBe('sk_secret');
    expect(container.innerHTML).not.toContain('sk_secret');
    expect(screen.queryByLabelText('ElevenLabs API key')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove key' }));
    expect(await screen.findByLabelText('ElevenLabs API key')).toHaveValue('');
  });

  it('downloads dictation, says what it uses and takes it away again', async () => {
    dictation = { kind: 'missing', size: 967_000_000 };
    renderTab('system');
    fireEvent.click(await screen.findByRole('button', { name: 'Download 967 MB' }));
    expect(
      await screen.findByText('Downloaded and ready. Uses 967 MB on this computer.'),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not downloaded yet.')).toBeVisible();
  });

  it('offers the download again when removing dictation fails part way', async () => {
    dictation = { kind: 'ready', size: 967_000_000 };
    const { answer } = main;
    main.answer = async (call) => {
      if (call.path !== 'listening.remove') return answer(call);
      dictation = { kind: 'missing', size: 967_000_000 };
      throw new Error('One file is in use.');
    };
    renderTab('system');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('button', { name: 'Download 967 MB' })).toBeEnabled();
  });

  it('plays a sample and stops it from the same button', async () => {
    localVoice = { kind: 'ready', size: SIZE };
    renderTab('local');
    fireEvent.click(await screen.findByRole('button', { name: 'Play sample' }));
    await waitFor(() => expect(asked).toContain('voice.speak'));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(asked).toContain('voice.stop'));
    expect(screen.getByRole('button', { name: 'Play sample' })).toBeVisible();
  });
});
