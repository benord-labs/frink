// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotColourContext } from '../../../../lib/bot/bot-chat';
import type { MessagePart } from '../../stores/message-store';
import { WorkLog } from '.';

await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  installFakeMain();
});

const step = (type: string, input = {}): MessagePart => ({
  type,
  toolCallId: 'call-1',
  state: 'input-available',
  input,
});

function show(part: MessagePart, colour: 'mint' | null) {
  render(
    <BotColourContext.Provider value={colour}>
      <WorkLog
        segments={[{ kind: 'run', key: 'run-1', entries: [{ part, index: 0 }] }]}
        isLive
        chatStatus="streaming"
        subChatId="sub-1"
        nestedToolIds={new Set()}
        renderPart={() => null}
      />
    </BotColourContext.Provider>,
  );
}

describe('the live line of a reply', () => {
  afterEach(cleanup);

  it.each([
    [step('tool-mcp__frink__tasks'), 'Checking the plan'],
    [step('tool-mcp__frink__browser_act', { action: 'type' }), 'Filling in the form'],
    [step('tool-mcp__app_stockroom__get_phone'), 'Checking Stockroom'],
  ])("is in plain words in the bot's chat", (part, words) => {
    show(part, 'mint');
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it('says nothing about tools before the first step has a name', () => {
    show({ ...step('tool-mcp__frink__tasks'), state: 'input-streaming' }, 'mint');
    expect(screen.getByText('Thinking')).toBeInTheDocument();
    expect(screen.queryByText(/tool/)).toBeNull();
  });

  it('names the server and tool in any other chat', () => {
    show(step('tool-mcp__plugin_stock_stock__get_phone'), null);
    expect(screen.getByText('Stock · Get Phone')).toBeInTheDocument();
  });
});
