import { expect, it } from 'vitest';
import { mayAnswerSeveral } from './naming';

const NAV = {
  chat: 'Navigation overhaul',
  title: 'Which parked feature gets finished first?',
  options: ['Usage limits', 'Chats that start chats'],
};
const SHOP = {
  chat: 'Umbrella company',
  title: 'Start the shop builder?',
  options: ['Start it', 'Not yet'],
};
const PLAN = {
  chat: 'Search',
  title: 'Has a plan for you to review',
  options: ['Approve the plan'],
};

it.each([
  'usage limits first, and yes to the shop builder',
  'start the navigation one, umbrella can wait',
  'shops can wait',
  'approve the plan',
  'yes to both',
  'the second one, and no to the other',
])('may be for several chats: %s', (text) => {
  expect(mayAnswerSeveral(text, NAV, [SHOP, PLAN])).toBe(true);
});

it.each([
  'usage limits first',
  'Usage limits',
  'the second one',
  'yes, go ahead and start it today',
  'not yet, let’s look again tomorrow',
  'finish the parked chats, then tell me',
])('is only for the open chat: %s', (text) => {
  expect(mayAnswerSeveral(text, NAV, [SHOP, PLAN])).toBe(false);
});

it('is only for the open chat when nothing else waits', () => {
  expect(mayAnswerSeveral('yes to both, and yes to the shop', NAV, [])).toBe(false);
});
