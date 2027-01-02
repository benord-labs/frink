// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { SteeredMessage } from '.';

// The bubble's imports reach the tRPC client, which wants the preload bridge as it loads.
vi.hoisted(() =>
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  }),
);

const SAVED = '/chat/one.steered.png';
const readSaved: ReadImageFile = (path) =>
  path === SAVED ? { dataUrl: 'data:image/png;base64,AAAA' } : { error: { message: 'gone' } };

const show = (input: { text: string; pictures?: string[] }) =>
  render(
    <SteeredMessage
      part={{ type: 'tool-Steer', toolCallId: 'steer-1', input }}
      useReadImage={readSaved}
    />,
  );

describe('SteeredMessage', () => {
  afterEach(cleanup);

  it('shows all of the words in the user’s own bubble, marked as steered', () => {
    const words =
      'furthermore, steering is hard to read, can it be a regular message that says so?';
    const { container } = show({ text: words });
    expect(container.querySelector('[data-user-bubble]')).toHaveTextContent(words);
    expect(screen.getByText('Steered')).toBeInTheDocument();
  });

  it('shows the pictures sent with it, and says when one is gone', () => {
    show({ text: 'see here', pictures: [SAVED, '/chat/deleted.png'] });
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByText('No longer on this computer')).toBeInTheDocument();
  });
});
