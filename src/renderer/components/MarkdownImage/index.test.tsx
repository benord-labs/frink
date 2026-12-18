// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadImageFile } from '../../lib/code-editor/files/use-read-image-file';
import { renderWithTrpc } from '../../lib/test-utils/render-with-trpc';
import { ChatMarkdownRenderer } from '../chat-markdown-renderer';
import { localImagePath } from './index';
import { LocalImage } from './LocalImage';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(cleanup);

const fakeRead: ReadImageFile = (path) =>
  path.endsWith('missing.png')
    ? { error: { message: 'File not found' } }
    : { dataUrl: 'data:image/png;base64,AAAA' };

describe('MarkdownImage', () => {
  it('knows a path on this machine from a web address, on every OS', () => {
    expect(localImagePath('/tmp/shots/agents%20dark.png')).toBe('/tmp/shots/agents dark.png');
    expect(localImagePath('file:///tmp/a.png')).toBe('/tmp/a.png');
    expect(localImagePath('file:///C:/shots/a.png')).toBe('C:/shots/a.png');
    expect(localImagePath('C:\\shots\\a.png')).toBe('C:\\shots\\a.png');
    expect(localImagePath('C:%5Cshots%5Cmy%20shot.png')).toBe('C:\\shots\\my shot.png');
    expect(localImagePath('/tmp/100%.png')).toBe('/tmp/100%.png');
    expect(localImagePath('https://example.com/a.png')).toBeNull();
    expect(localImagePath('//cdn.example.com/a.png')).toBeNull();
    expect(localImagePath('/c:/shots/a.png')).toBe('/c:/shots/a.png');
  });

  it('shows an image on this machine through the app, and says why one can’t be shown', () => {
    render(
      <LocalImage
        path="/tmp/shots/agents.png"
        alt="Agents tab"
        className=""
        readImage={fakeRead}
      />,
    );
    expect(screen.getByRole('img', { name: 'Agents tab' }).getAttribute('src')).toBe(
      'data:image/png;base64,AAAA',
    );
    render(<LocalImage path="/tmp/missing.png" alt="Old shot" className="" readImage={fakeRead} />);
    expect(screen.getByText('Old shot: File not found')).toBeTruthy();
  });

  it('shows a local image once the agent has written it', async () => {
    let reads = 0;
    renderWithTrpc(<ChatMarkdownRenderer content={'![Shot](/tmp/shots/later.png)'} />, async () => {
      reads += 1;
      if (reads === 1) throw new Error('File or folder not found');
      return { dataUrl: 'data:image/png;base64,BBBB' };
    });
    expect(await screen.findByText('Shot: File or folder not found')).toBeTruthy();
    const shot = await screen.findByRole('img', { name: 'Shot' }, { timeout: 5_000 });
    expect(shot.getAttribute('src')).toBe('data:image/png;base64,BBBB');
  });

  it('shows a local image in chat markdown as the app read it, and a web one as is', async () => {
    const asked: string[] = [];
    renderWithTrpc(
      <ChatMarkdownRenderer
        content={'![Shot](/tmp/shots/agents.png) ![Chart](https://example.com/a.png)'}
      />,
      async (op) => {
        asked.push(`${op.path} ${JSON.stringify(op.input)}`);
        return { dataUrl: 'data:image/png;base64,AAAA' };
      },
    );
    expect((await screen.findByRole('img', { name: 'Shot' })).getAttribute('src')).toBe(
      'data:image/png;base64,AAAA',
    );
    expect(screen.getByRole('img', { name: 'Chart' }).getAttribute('src')).toBe(
      'https://example.com/a.png',
    );
    expect(asked).toEqual(['files.readImageFile {"filePath":"/tmp/shots/agents.png"}']);
  });
});
