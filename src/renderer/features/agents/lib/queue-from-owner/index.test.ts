import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMessageQueueStore } from '../../stores/message-queue-store';
import { type AgentQueueItem, createQueueItem } from '../queue-utils';
import { tellOfQueued } from './index';

const store = useMessageQueueStore;
const add = (id: string, message: string, over: Partial<AgentQueueItem> = {}) =>
  store.getState().addToQueue('sub-a', { ...createQueueItem(id, message), ...over });

let stop = () => {};
beforeEach(() => store.setState({ queues: {}, editingItemIds: {} }));
afterEach(() => stop());

/** What main hears, in its order. */
function listens() {
  const heard: string[][] = [];
  stop = tellOfQueued(() => ({
    noteQueued: {
      mutate: async ({ subChatId, text, id }) => void heard.push([subChatId, id, text]),
    },
    noteUnqueued: { mutate: async ({ subChatId, id }) => void heard.push([subChatId, id]) },
  }));
  return heard;
}

it('tells main of a queued message at once, and only once', () => {
  const heard = listens();
  add('a', 'No, wait');
  expect(heard).toEqual([['sub-a', 'a', 'No, wait']]);
  add('b', 'Monday then');
  expect(heard.slice(1)).toEqual([['sub-a', 'b', 'Monday then']]);
});

it('tells main when it leaves the queue, and again when it is put back unsent', () => {
  const heard = listens();
  add('a', 'No, wait');
  const item = store.getState().popItem('sub-a', 'a')!;
  store.getState().prependItem('sub-a', item);
  store.getState().removeFromQueue('sub-a', 'a');
  const waits = ['sub-a', 'a', 'No, wait'];
  expect(heard).toEqual([waits, ['sub-a', 'a'], waits, ['sub-a', 'a']]);
});

it('tells main of what was queued before the window loaded again', () => {
  add('a', 'No, wait');
  expect(listens()).toEqual([['sub-a', 'a', 'No, wait']]);
});

it('says nothing of what nobody typed', () => {
  const heard = listens();
  add('a', 'Do step two', { source: 'flow-dispatch' });
  add('b', 'Do step three', { dispatchTaskId: 'task' });
  add('c', 'Carry on', { approvedPlanContext: { planText: 'The plan' } });
  store.getState().clearQueue('sub-a');
  expect(heard).toEqual([]);
});

it('keeps the message queued when main cannot be told', async () => {
  const fails = { mutate: () => Promise.reject(new Error('gone')) };
  stop = tellOfQueued(() => ({ noteQueued: fails, noteUnqueued: fails }));
  add('a', 'No, wait');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.getState().queues['sub-a']?.map((item) => item.message)).toEqual(['No, wait']);
});
