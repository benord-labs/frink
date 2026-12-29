import { describe, expect, it } from 'vitest';
import type { MobileChatSummary } from '@frink/shared/types/remote/mobile';
import {
  acceptsMessage,
  actionEnabled,
  chatPollInterval,
  composerMode,
  composerPlaceholder,
  headerState,
} from './chat-state';

describe('composerMode', () => {
  const typed = { text: 'Also this', files: 0 };
  const empty = { text: ' ', files: 0 };

  it('sends when idle and ready, and says so when the computer is not ready', () => {
    expect(composerMode('idle', typed, true, false)).toBe('send');
    expect(composerMode('idle', typed, false, false)).toBe('unavailable');
  });

  it('steers typed text into a running turn and stops it when the box is empty', () => {
    expect(composerMode('running', typed, true, false)).toBe('steer');
    expect(composerMode('running', { text: '', files: 1 }, true, false)).toBe('stop');
  });

  it('sends into a background wait, as desktop does, and stops it when the box is empty', () => {
    expect(composerMode('background', typed, true, false)).toBe('send');
    expect(composerMode('background', { text: '', files: 1 }, true, false)).toBe('send');
    expect(composerMode('background', empty, true, false)).toBe('stop');
    expect(composerMode('background', typed, false, false)).toBe('stop');
  });

  it('only offers Stop while a Flow step waits on background work', () => {
    expect(composerMode('background', typed, true, true)).toBe('stop');
    expect(composerMode('background', { text: '', files: 1 }, true, true)).toBe('stop');
  });
});

describe('composerPlaceholder', () => {
  it('says where to open Frink when the computer cannot run chats', () => {
    expect(composerPlaceholder('idle', false, false)).toBe('Open Frink on your computer to chat');
    expect(composerPlaceholder('idle', true, false)).toBe('Message Frink');
  });

  it('names the bot in its own chat', () => {
    expect(composerPlaceholder('idle', true, false, 'Pip')).toBe('Message Pip');
    expect(composerPlaceholder('running', true, false, 'Pip')).toBe('Guide Pip while it works');
  });
});

describe('acceptsMessage', () => {
  it('takes files and text when idle or in a plain chat’s background wait, with the computer ready', () => {
    expect(acceptsMessage('idle', true, false)).toBe(true);
    expect(acceptsMessage('background', true, false)).toBe(true);
    expect(acceptsMessage('background', false, false)).toBe(false);
    expect(acceptsMessage('background', true, true)).toBe(false);
    expect(acceptsMessage('running', true, false)).toBe(false);
  });
});

it('polls busy chats faster than idle ones', () => {
  expect(chatPollInterval('running')).toBe(2000);
  expect(chatPollInterval('background')).toBe(2000);
  expect(chatPollInterval('idle')).toBe(4000);
  expect(chatPollInterval(undefined)).toBe(4000);
});

describe('actionEnabled', () => {
  const draft = { text: '', files: 0, uploading: false, failed: false };

  it('always allows Stop, and a steer only with text', () => {
    expect(actionEnabled('stop', draft)).toBe(true);
    expect(actionEnabled('steer', { ...draft, files: 1 })).toBe(false);
    expect(actionEnabled('steer', { ...draft, text: 'Also this' })).toBe(true);
  });

  it('sends text or files once every file has uploaded', () => {
    expect(actionEnabled('send', draft)).toBe(false);
    expect(actionEnabled('send', { ...draft, files: 1 })).toBe(true);
    expect(actionEnabled('send', { ...draft, text: 'Hi', uploading: true })).toBe(false);
    expect(actionEnabled('send', { ...draft, text: 'Hi', failed: true })).toBe(false);
    expect(actionEnabled('unavailable', { ...draft, text: 'Hi' })).toBe(false);
  });
});

describe('headerState', () => {
  const running = { activity: 'running' as const, elapsed: 'Working for 12s' };

  it('says that the chat waits for you, whatever else it does', () => {
    const waiting = { words: 'Waiting for you', color: 'attention' };
    expect(headerState({ ...running, isWaiting: true })).toEqual(waiting);
  });

  it('says what a chat does, and nothing of one at rest', () => {
    expect(headerState(running)).toEqual({ words: 'Working for 12s', color: 'accent' });
    expect(headerState({ activity: 'background', elapsed: '' })).toEqual({
      words: 'Background',
      color: 'secondary',
    });
    expect(headerState({ activity: 'idle', elapsed: '' })).toBeNull();
    expect(headerState({ activity: undefined, elapsed: '' })).toBeNull();
  });
});
