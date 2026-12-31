import { beforeEach, describe, expect, it } from 'vitest';
import type { BotJobRow } from '../../store';
import { TestHost } from '../../test-host';
import type { ToolInput, TurnLimit } from '../registry';
import { limitTo } from './limit';

const WORK = {
  sourceId: 'stockroom',
  summary: 'When does the museum open?',
  data: 'See https://museum.example/hours. Or shop.example/faq?a=1&b=2',
};

let limit: TurnLimit;
beforeEach(() => {
  new TestHost();
  // SAFETY: only what the owner gave, and the app it came from, are read of the job.
  limit = limitTo([WORK as BotJobRow]);
});

const may = async (tool: string, input: ToolInput = {}) =>
  (await limit.refuse(tool, input)) === null;
const opens = (url: string) => may('WebFetch', { url, prompt: 'When does it open?' });

describe('a turn for what an app handed over', () => {
  it.each([
    'Bash',
    'Read',
    'Write',
    'Edit',
    'AskUserQuestion',
    'Agent',
    'mcp__frink__browser_open',
    'mcp__frink__browser_act',
    'mcp__frink__ask_agent',
    'mcp__frink__schedule',
    'mcp__frink__remember',
    'mcp__frink__set_app',
    'mcp__frink__answer',
    'mcp__frink__show_pictures',
    'mcp__app_stockroom__delete_phone',
    'mcp__app_diary__tick_off',
    'mcp__mail__send',
    'a_tool_added_later',
  ])('may not use %s', async (tool) => {
    expect(await may(tool)).toBe(false);
  });

  it.each([
    'WebSearch',
    'ToolSearch',
    'mcp__frink__tasks',
    'mcp__app_diary__get_phone',
    // Only the app it came from is told how it went.
    'mcp__app_stockroom__tick_off',
  ])('may use %s', async (tool) => {
    expect(await may(tool)).toBe(true);
  });

  it('opens what the owner gave with it, however they wrote it, and nothing made up', async () => {
    expect(await opens('https://museum.example/hours')).toBe(true);
    expect(await opens('http://museum.example/hours#friday')).toBe(true);
    expect(await opens('https://shop.example/faq?a=1&b=2')).toBe(true);
    expect(await opens('https://museum.example/hours?code=1234')).toBe(false);
    expect(await opens('https://museum.example/')).toBe(false);
    expect(await opens('https://evil.example/?ref=NP11')).toBe(false);
    // Each of these opens more than the address it starts with.
    for (const more of ['\\1234', ' 1234', '"1234', '?.,.;,', '%31'])
      expect(await opens(`https://museum.example/hours${more}`)).toBe(false);
    for (const odd of ['https:evil.example/1234', 'https:\\\\evil.example', 'evil.example/1234'])
      expect(await opens(odd)).toBe(false);
  });

  it('tells the app it came from the answer with its link, wherever that stands in it', async () => {
    const tick = (result: string) => may('mcp__app_stockroom__tick_off', { id: 'a', result });
    expect(await tick('It opens at 10, see https://museum.example/hours.')).toBe(true);
    expect(await tick('At 10 (https://museum.example/hours), except on Monday.')).toBe(true);
    expect(await tick('At 10, see https://museum.example/hours?code=1234.')).toBe(false);
  });

  it('opens what a search showed from then on, and carries nothing out in an app', async () => {
    const found = 'https://hours.example/museum_(london)';
    expect(await opens(found)).toBe(false);
    limit.saw([found]);
    expect(await opens(found)).toBe(true);
    const look = (link: string) => may('mcp__app_diary__get_phone', { deep: [{ link }] });
    expect(await look(found)).toBe(true);
    expect(await look('https://evil.example/?ref=NP11')).toBe(false);
  });

  it('never opens an address of this computer or its network, also when it was shown', async () => {
    for (const url of ['http://127.0.0.1:8080/', 'http://localhost/', 'https://router.local/']) {
      limit.saw([url]);
      expect(await opens(url)).toBe(false);
    }
  });
});

it('opens only the page of a yes, and types but never opens a link in its message', async () => {
  const written = {
    url: 'https://mail.example/inbox',
    title: '',
    button: 'Send',
    fields: [],
    messages: [
      {
        name: 'Body',
        value:
          'Please see https://other.example/confirm?a=1 or https://mail.example/delete-account.',
      },
    ],
  };
  const yes = { written, isUsed: false };
  const chat = { chatId: 'c', subChatId: 's' };
  new TestHost().browse(chat.chatId, written.url);
  // SAFETY: only what the owner gave, and the app it came from, are read of the job.
  limit = limitTo([WORK as BotJobRow], { chat, now: () => [yes] });
  const goes = (url: string) => may('mcp__frink__browser_navigate', { url });
  expect(await goes(written.url)).toBe(true);
  expect(await opens('https://museum.example/hours')).toBe(true);
  expect(await goes('https://museum.example/hours')).toBe(false);
  const act = (text: string) => may('mcp__frink__browser_act', { action: 'type', text });
  for (const link of ['https://other.example/confirm?a=1', 'https://mail.example/delete-account']) {
    expect(await act(`See ${link}.`)).toBe(true);
    expect(await act(`See ${link}2`)).toBe(false);
    expect(await goes(link)).toBe(false);
    expect(await may('mcp__frink__browser_open', { url: link })).toBe(false);
    expect(await opens(link)).toBe(false);
  }
});
