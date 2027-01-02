// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArtifactFile, ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import { TurnPictures } from './index';

afterEach(cleanup);

const readImage = (path: string) => ({ dataUrl: `data:image/jpeg;base64,${path}` });
const shot = (id: string, url: string): ChatArtifact => {
  const view: ArtifactFile = {
    path: `/data/${id}.jpg`,
    width: 1280,
    height: 800,
    bytes: 1,
    mime: 'image/jpeg',
  };
  return { v: 1, id, createdAt: 0, kind: 'screenshot', page: { url, title: id }, view, full: view };
};
const show = (...pictures: ChatArtifact[]) =>
  render(<TurnPictures pictures={pictures} useReadImage={readImage} />);
const large = () => screen.queryAllByRole('figure').map((figure) => figure.textContent);

describe('TurnPictures', () => {
  it('shows the last of the work large and swaps in the one pressed', () => {
    show(shot('Basket', 'http://localhost:3000/basket'), shot('Shop', 'http://localhost:3000/'));
    expect(large()).toEqual([expect.stringContaining('localhost:3000')]);
    const [basket, shop] = screen.getAllByRole('button', { name: 'Screenshot · localhost:3000' });
    expect(shop?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(basket!);
    expect(large()).toEqual([expect.stringContaining('localhost:3000/basket')]);
    expect(basket?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps websites it only looked at small until one is pressed', () => {
    show(shot('A', 'https://a.example/'), shot('B', 'https://b.example/'));
    expect(large()).toEqual([]);
    const first = screen.getByRole('button', { name: 'Screenshot · a.example' });
    fireEvent.click(first);
    expect(large()).toEqual([expect.stringContaining('a.example')]);
    fireEvent.click(first);
    expect(large()).toEqual([]);
  });

  it('leaves one line, and no empty space, for a picture whose file is gone', () => {
    const gone = () => ({ error: { message: 'File or folder not found' } });
    const { container } = render(
      <TurnPictures pictures={[shot('Shop', 'http://localhost:3000/')]} useReadImage={gone} />,
    );
    expect(screen.getByText('No longer on this computer')).toBeDefined();
    expect(container.querySelector('[style*="aspect-ratio"]')).toBeNull();
  });

  it('needs no row for a single picture', () => {
    show(shot('Shop', 'http://localhost:3000/'));
    expect(large()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Screenshot/ })).toBeNull();
  });
});
