// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ArtifactFile,
  CHAT_ARTIFACT_PART_TYPE,
  type ChatArtifact,
  isChatArtifactPart,
} from '../../../../shared/types/chat-artifacts';
import type { ImageFileRead } from '../../../lib/code-editor/files/use-read-image-file';
import { ChatArtifactCard } from './index';

const readImage = vi.fn<(path: string) => ImageFileRead>();

afterEach(() => {
  cleanup();
  readImage.mockReset();
});

const file = (name: string, width = 1280, height = 800): ArtifactFile => ({
  path: `/data/chat-artifacts/sub1/${name}`,
  width,
  height,
  bytes: 10,
  mime: 'image/jpeg',
});

const page = { url: 'http://localhost:3000/settings', title: 'Settings' };
const base = { v: 1 as const, id: 'a1', createdAt: 0 };

function readsAll(): void {
  readImage.mockImplementation((path) => ({ dataUrl: `data:image/jpeg;base64,${path}` }));
}

describe('ChatArtifactCard', () => {
  it('shows a screenshot with its page caption and reads the full file only on zoom', () => {
    readsAll();
    const artifact: ChatArtifact = {
      ...base,
      kind: 'screenshot',
      page,
      view: file('a1.view.jpg'),
      full: file('a1.full.jpg', 2560, 1600),
    };
    render(<ChatArtifactCard artifact={artifact} useReadImage={readImage} />);
    expect(screen.getByText('localhost:3000/settings')).toBeDefined();
    expect(readImage.mock.calls.map(([path]) => path)).toEqual([artifact.view.path]);
    fireEvent.click(screen.getByRole('img', { name: 'Screenshot of Settings' }));
    expect(readImage).toHaveBeenCalledWith(artifact.full.path);
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('says the picture is gone instead of a raw read error when its file was removed', () => {
    readImage.mockReturnValue({ error: { message: 'ENOENT: no such file' } });
    render(
      <ChatArtifactCard
        artifact={{
          ...base,
          kind: 'screenshot',
          page,
          view: file('a1.view.jpg'),
          full: file('a1.full.jpg'),
        }}
        useReadImage={readImage}
      />,
    );
    expect(screen.getByText('No longer on this computer')).toBeDefined();
    expect(screen.queryByText(/ENOENT/)).toBeNull();
    expect(screen.getByText('localhost:3000/settings')).toBeDefined();
  });

  it('summarises page trouble and lists it on request', () => {
    readsAll();
    render(
      <ChatArtifactCard
        artifact={{
          ...base,
          kind: 'screenshot',
          page,
          view: file('a1.view.jpg'),
          full: file('a1.full.jpg'),
          issues: {
            console: [
              { level: 'error', text: 'TypeError: x is undefined' },
              { level: 'error', text: 'Failed to load' },
            ],
            network: [{ method: 'GET', url: 'http://localhost:3000/api', status: 500 }],
          },
        }}
        useReadImage={readImage}
      />,
    );
    const summary = screen.getByRole('button', { name: '2 console errors · 1 failed request' });
    expect(screen.queryByText(/TypeError/)).toBeNull();
    fireEvent.click(summary);
    expect(screen.getByText(/TypeError: x is undefined/)).toBeDefined();
    expect(screen.getByText('GET http://localhost:3000/api · 500')).toBeDefined();
  });

  it('wipes between before and after and marks changed regions', () => {
    readsAll();
    const { container } = render(
      <ChatArtifactCard
        artifact={{
          ...base,
          kind: 'proof',
          page,
          before: file('a1.before.png', 1000, 500),
          after: file('a1.after.png', 1000, 500),
          regions: [{ x: 100, y: 50, w: 200, h: 100 }],
          changedPct: 4.2,
        }}
        useReadImage={readImage}
      />,
    );
    expect(screen.getByText('4% changed')).toBeDefined();
    const region = container.querySelector<HTMLElement>('[data-slot="proof-region"]');
    expect(region?.style.left).toBe('10%');
    expect(region?.style.width).toBe('20%');
    const before = screen.getByRole('img', { name: 'Before' });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '30' } });
    expect(before.style.clipPath).toBe('inset(0 70% 0 0)');
    fireEvent.click(screen.getByRole('button', { name: 'Open before and after' }));
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('lays a contact sheet out by width and theme and zooms into the chosen cell', () => {
    readsAll();
    render(
      <ChatArtifactCard
        artifact={{
          ...base,
          kind: 'contact-sheet',
          page,
          cells: [
            { width: 1280, theme: 'dark', view: file('a1.cdark.jpg') },
            { width: 390, theme: 'light', view: file('a1.mlight.jpg') },
            { width: 1280, theme: 'light', view: file('a1.clight.jpg') },
            { width: 390, theme: 'dark', view: file('a1.mdark.jpg') },
          ],
        }}
        useReadImage={readImage}
      />,
    );
    const labels = screen.getAllByRole('img').map((img) => img.getAttribute('alt'));
    expect(labels).toEqual([
      '390 px · Light',
      '1280 px · Light',
      '390 px · Dark',
      '1280 px · Dark',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Open 390 px · Dark' }));
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('shows a picture a helper made, and who made it', () => {
    readsAll();
    const artifact: ChatArtifact = {
      ...base,
      kind: 'picture',
      madeBy: 'Codex',
      view: file('a1.picture.png'),
    };
    expect(isChatArtifactPart({ type: CHAT_ARTIFACT_PART_TYPE, data: artifact })).toBe(true);
    render(<ChatArtifactCard artifact={artifact} useReadImage={readImage} />);
    expect(screen.getByRole('figure', { name: 'Picture · Codex' })).toBeDefined();
    expect(screen.getByRole('img', { name: 'Picture made by Codex' })).toBeDefined();
    expect(screen.getByText('Made by Codex')).toBeDefined();
  });

  it('shows one of the user’s own pictures under its caption, or with none', () => {
    readsAll();
    const own: ChatArtifact = { ...base, kind: 'picture', view: file('a1.shown.jpg') };
    expect(isChatArtifactPart({ type: CHAT_ARTIFACT_PART_TYPE, data: own })).toBe(true);
    const { container, rerender } = render(
      <ChatArtifactCard artifact={own} useReadImage={readImage} />,
    );
    expect(screen.getByRole('img', { name: 'Picture' })).toBeDefined();
    expect(container.querySelector('figcaption')).toBeNull();

    rerender(
      <ChatArtifactCard artifact={{ ...own, caption: 'Before' }} useReadImage={readImage} />,
    );
    expect(screen.getByRole('figure', { name: 'Before' })).toBeDefined();
    expect(container.querySelector('figcaption')?.textContent).toBe('Before');
  });

  it('still needs a page for a card that shows one', () => {
    const data = {
      ...base,
      kind: 'screenshot',
      view: file('a.view.jpg'),
      full: file('a.full.jpg'),
    };
    expect(isChatArtifactPart({ type: CHAT_ARTIFACT_PART_TYPE, data })).toBe(false);
  });

  it('renders nothing for the reserved recording kind', () => {
    const { container } = render(
      <ChatArtifactCard
        artifact={{
          ...base,
          kind: 'recording',
          page,
          file: file('a1.rec.webm'),
          durationMs: 1,
          chapters: [],
        }}
        useReadImage={readImage}
      />,
    );
    expect(container.innerHTML).toBe('');
    expect(readImage).not.toHaveBeenCalled();
  });
});
