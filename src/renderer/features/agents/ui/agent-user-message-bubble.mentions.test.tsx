// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeForMentionToken } from '../../../../shared/lib/mentions/mention-token-codec';
import { TooltipProvider } from '../../../components/ui/tooltip';
import { chatMarkdownModeAtom } from '../atoms';
import { AgentUserMessageBubble } from './agent-user-message-bubble';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** Mention chips are the bubble's only keyboard-focusable spans. */
function chipLabels(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll('span[tabindex="0"]'), (chip) => chip.textContent);
}

function renderWithMarkdownOn(textContent: string) {
  const store = createStore();
  store.set(chatMarkdownModeAtom, 'rendered');
  return render(
    <Provider store={store}>
      <TooltipProvider>
        <AgentUserMessageBubble messageId="m" textContent={textContent} />
      </TooltipProvider>
    </Provider>,
  );
}

describe('AgentUserMessageBubble mentions with markdown rendering on', () => {
  afterEach(() => {
    cleanup();
  });

  it('draws the chip inside rendered markdown', () => {
    const { container } = renderWithMarkdownOn(
      '@[file:local:.oxlintrc.json] fix the **lint** rule',
    );

    expect(chipLabels(container)).toStrictEqual(['.oxlintrc.json']);
    expect(container.querySelector('.prose strong')).toHaveTextContent('lint');
    expect(container).not.toHaveTextContent('@[');
  });

  it('renders a list whose items are only mentions as markdown', () => {
    const { container } = renderWithMarkdownOn(
      'Review these:\n- @[file:local:src/a.ts]\n- @[file:local:src/b.ts]',
    );

    expect(container.querySelectorAll('.prose li')).toHaveLength(2);
    expect(chipLabels(container)).toStrictEqual(['a.ts', 'b.ts']);
    expect(container).not.toHaveTextContent('@[');
  });

  it('keeps a message without markdown on the plain mention view', () => {
    const { container } = renderWithMarkdownOn('@[file:local:.oxlintrc.json] how are you?');

    expect(chipLabels(container)).toStrictEqual(['.oxlintrc.json']);
    expect(container.querySelector('.prose')).toBeNull();
    expect(container).not.toHaveTextContent('@[');
  });
});

describe('AgentUserMessageBubble page parts', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows a picked part as one numbered chip that holds its picture, not a loose image', () => {
    const details = encodeForMentionToken('Part 1: Button “Save”\nPage: http://localhost:3000/');
    const image = (filename: string) => ({
      type: 'data-image',
      data: { filename, base64Data: 'AAEC', mediaType: 'image/jpeg' },
    });
    const { container, getByLabelText } = render(
      <Provider store={createStore()}>
        <TooltipProvider>
          <AgentUserMessageBubble
            messageId="m"
            textContent={`@[element:Button “Save”:page-part-a1.jpg:${details}] wider`}
            imageParts={[image('screenshot.png'), image('page-part-a1.jpg')]}
          />
        </TooltipProvider>
      </Provider>,
    );

    expect(getByLabelText('Page part 1: Button “Save”')).toBeInTheDocument();
    expect(Array.from(container.querySelectorAll('img'), (img) => img.alt)).toEqual([
      'screenshot.png',
    ]);
  });
});
