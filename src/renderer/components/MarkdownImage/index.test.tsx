// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadImageFile } from '../../lib/code-editor/files/use-read-image-file';
import { renderWithTrpc } from '../../lib/test-utils/render-with-trpc';
import { ChatMarkdownRenderer, MemoizedMarkdown } from '../chat-markdown-renderer';
import { localImagePath, MarkdownImage } from './index';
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
    expect(localImagePath('file:///tmp/a#1.png')).toBe('/tmp/a#1.png');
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

  it('never puts the web address of a picture source on the page', () => {
    const content =
      '<picture><source srcset="https://x.example/a.png"><img src="https://x.example/b.png" alt="Shot"></picture>';
    const { container } = render(
      <>
        <ChatMarkdownRenderer content={content} />
        <MemoizedMarkdown id="m" content={content} />
      </>,
    );
    expect(screen.getAllByRole('button', { name: /Shot/ })).toHaveLength(2);
    expect(container.querySelector('source, [srcset], img')).toBeNull();
  });

  it('shows a local image in chat markdown as the app read it', async () => {
    const asked: string[] = [];
    renderWithTrpc(
      <ChatMarkdownRenderer content={'![Shot](/tmp/shots/agents.png)'} />,
      async (op) => {
        asked.push(`${op.path} ${JSON.stringify(op.input)}`);
        return { dataUrl: 'data:image/png;base64,AAAA' };
      },
    );
    expect((await screen.findByRole('img', { name: 'Shot' })).getAttribute('src')).toBe(
      'data:image/png;base64,AAAA',
    );
    expect(asked).toEqual(['files.readImageFile {"filePath":"/tmp/shots/agents.png"}']);
  });

  it('loads a web image in a reply only once the user asks for it, and does not ask again', () => {
    const reply = '![Chart](https://example.com/a.png?d=secret)';
    const { container, rerender } = render(<ChatMarkdownRenderer content={reply} />);
    expect(document.documentElement.innerHTML).not.toContain('d=secret');

    fireEvent.click(screen.getByRole('button', { name: 'Chart from example.com. Click to load.' }));
    rerender(<ChatMarkdownRenderer content={`${reply}\n\nMore text`} />);

    expect(screen.getByRole('img', { name: 'Chart' }).getAttribute('src')).toBe(
      'https://example.com/a.png?d=secret',
    );
    expect(container.querySelector('button')).toBeNull();
  });

  it('asks again when a loaded web image is replaced by another address', () => {
    const { rerender } = render(<MarkdownImage src="https://example.com/a.png" />);
    fireEvent.click(screen.getByRole('button', { name: 'Image from example.com. Click to load.' }));
    rerender(<MarkdownImage src="//evil.example/b.png" />);
    expect(screen.getByRole('button', { name: /^Image from evil\.example/ })).toBeTruthy();
  });

  it.each([
    String.raw`\\evil.example\s\a.png`,
    '/%5Cevil.example/s/a.png',
    '/%2Fevil.example/s/a.png',
    String.raw`\%2Fevil.example/s/a.png`,
    'file:////evil.example/s/a.png',
    'FILE:///%5Cevil.example/s/a.png',
    ' fi\tle:////evil.example/s/a.png',
  ])('asks before reading %j, which makes Windows contact another computer', (src) => {
    render(<MarkdownImage src={src} />);
    expect(screen.getByRole('button', { name: /^Image from evil\.example\./ })).toBeTruthy();
  });

  it('loads an image inside a link without opening the link', () => {
    const opened = vi.fn();
    render(
      <a href="https://example.com" onClick={opened}>
        <MarkdownImage src="https://example.com/badge.png" alt="Build" />
      </a>,
    );
    // fireEvent returns false when the click's default action was prevented.
    expect(fireEvent.click(screen.getByRole('button'))).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  });

  it('shows an image carried in the reply itself without asking', () => {
    render(<MarkdownImage src="data:image/png;base64,AAAA" alt="Inline" />);
    expect(screen.getByRole('img', { name: 'Inline' })).toBeTruthy();
  });
});
