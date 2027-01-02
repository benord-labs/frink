import { describe, expect, it } from 'vitest';
import type { ArtifactFile, ChatArtifact } from '../../types/chat-artifacts';
import { leadPicture } from './turn-pictures';

const view: ArtifactFile = {
  path: '/data/a.jpg',
  width: 1280,
  height: 800,
  bytes: 1,
  mime: 'image/jpeg',
};
const shot = (id: string, url: string): ChatArtifact => ({
  v: 1,
  id,
  createdAt: 0,
  kind: 'screenshot',
  page: { url },
  view,
  full: view,
});
const made: ChatArtifact = { v: 1, id: 'made', createdAt: 0, kind: 'picture', view };

describe('leadPicture', () => {
  it('leads with the last picture of the turn’s own work, not the last website', () => {
    const pictures = [
      shot('first', 'http://localhost:3000/'),
      shot('last', 'http://127.0.0.1:5173/basket'),
      shot('site', 'https://example.com/'),
    ];
    expect(leadPicture(pictures)?.id).toBe('last');
  });

  it.each([
    ['a made picture', made, 'made'],
    ['a page opened from a file', shot('file', 'file:///work/page.html'), 'file'],
    ['a website', shot('site', 'https://example.com/'), undefined],
    [
      'a site whose name only starts like this computer',
      shot('x', 'http://localhost.example.com/'),
      undefined,
    ],
    ['an address that cannot be read', shot('odd', 'not an address'), undefined],
  ])('%s', (_name, picture, lead) => {
    expect(leadPicture([picture])?.id).toBe(lead);
  });
});
