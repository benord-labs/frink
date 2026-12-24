import { expect, it, vi } from 'vitest';
import { BRIEF_PANEL_CHANNELS } from '../shared/types/brief';
import { createBriefApi } from './brief';

it('sends each request on the channel the main process listens to', () => {
  const send = vi.fn();
  const briefApi = createBriefApi({ send });
  briefApi.setPending(true);
  briefApi.show('talk');
  briefApi.hide();
  briefApi.resize(320);
  briefApi.recordShortcut(true);

  expect(send.mock.calls).toEqual([
    [BRIEF_PANEL_CHANNELS.setPending, true],
    [BRIEF_PANEL_CHANNELS.show, 'talk'],
    [BRIEF_PANEL_CHANNELS.hide],
    [BRIEF_PANEL_CHANNELS.resize, 320],
    [BRIEF_PANEL_CHANNELS.recordShortcut, true],
  ]);
});
