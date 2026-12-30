import { describe, expect, it } from 'vitest';
import { resolveUpdateFeedUrl as appResolver } from '../../src/main/lib/platform/update-feed/index.ts';
import { assertReleaseEnv, resolveUpdateFeedUrl } from './assert-release-env.mjs';

// The gate and the app must agree: a value the gate passes but the app rejects ships an
// official build with the updater silently off, stranding every user on that version.
const CASES = [
  undefined,
  '',
  '  \n',
  'http://feed.example/',
  'not a url',
  'https://',
  'file:///tmp/feed/',
  '"https://feed.example/"',
  "'https://feed.example/'",
  'https://user:secret@feed.example/',
  'https://feed.example',
  ' https://feed.example/frink \n',
  'https://feed.example/frink?channel=beta',
  'HTTPS://Feed.Example/',
];

describe('resolveUpdateFeedUrl (release gate copy)', () => {
  it.each(CASES.map((c) => [JSON.stringify(c), c]))(
    'matches the app resolver for %s',
    (_label, raw) => {
      expect(resolveUpdateFeedUrl(raw)).toBe(appResolver(raw));
    },
  );
});

const COMPLETE = {
  MAIN_VITE_UPDATE_FEED_URL: 'https://feed.example',
  MAIN_VITE_GOOGLE_CLIENT_ID: 'id-1',
  MAIN_VITE_GOOGLE_CLIENT_SECRET: 'secret-1',
};

describe('assertReleaseEnv', () => {
  it('throws naming the variable when the feed is unset', () => {
    expect(() => assertReleaseEnv({})).toThrow(/MAIN_VITE_UPDATE_FEED_URL/);
  });

  it('throws when the feed is set but unusable (would ship updater-off)', () => {
    expect(() => assertReleaseEnv({ MAIN_VITE_UPDATE_FEED_URL: 'http://feed.example/' })).toThrow(
      /https/,
    );
  });

  it('returns the normalised feed for a valid value', () => {
    expect(assertReleaseEnv(COMPLETE)).toBe('https://feed.example/');
  });

  it.each(['MAIN_VITE_GOOGLE_CLIENT_ID', 'MAIN_VITE_GOOGLE_CLIENT_SECRET'])(
    'throws when %s is missing or was pasted with a line break (would ship a Gmail plugin that cannot connect)',
    (name) => {
      expect(() => assertReleaseEnv({ ...COMPLETE, [name]: '' })).toThrow(name);
      expect(() => assertReleaseEnv({ ...COMPLETE, [name]: 'pasted\n' })).toThrow(name);
    },
  );
});
