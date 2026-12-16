import { describe, expect, it } from 'vitest';
import type { DevServerTarget } from '../../../../shared/types/browser';
import { chooseDevServer, type DevServerWatch, listDevServers } from './resolve-dev-server';

const NEXT: DevServerTarget = { port: 3000, label: 'next', url: 'http://localhost:3000/' };
const VITE: DevServerTarget = {
  port: 5173,
  label: 'vite · feature-x',
  url: 'http://localhost:5173/',
};

describe('chooseDevServer', () => {
  it('opens the only server when none is named', () => {
    expect(chooseDevServer([VITE], undefined)).toEqual({ ok: true, url: VITE.url });
  });

  it('asks which one when several run, and explains how to start one when none does', () => {
    const several = chooseDevServer([NEXT, VITE], undefined);
    expect(several).toEqual({
      ok: false,
      message:
        'Several dev servers are running: :3000 (next), :5173 (vite · feature-x). Pass devServer with the port or name.',
    });
    expect(chooseDevServer([], undefined)).toMatchObject({ ok: false });
  });

  it('matches a port, a ":port" string, a label or part of one', () => {
    for (const wanted of [5173, ':5173', 'vite', 'Feature-X']) {
      expect(chooseDevServer([NEXT, VITE], wanted), String(wanted)).toEqual({
        ok: true,
        url: VITE.url,
      });
    }
  });

  it('opens an unlisted port on localhost, but refuses an unknown name', () => {
    expect(chooseDevServer([NEXT], 8080)).toEqual({ ok: true, url: 'http://localhost:8080/' });
    expect(chooseDevServer([NEXT], 'storybook')).toEqual({
      ok: false,
      message: 'No dev server called "storybook". Running: :3000 (next).',
    });
  });
});

describe('chooseDevServer refusals', () => {
  const VITE_DOCS: DevServerTarget = {
    port: 5174,
    label: 'vite · docs',
    url: 'http://localhost:5174/',
  };

  it('refuses an empty or colon-only name instead of opening the first server', () => {
    for (const wanted of ['', '  ', ':']) {
      expect(chooseDevServer([NEXT, VITE], wanted), JSON.stringify(wanted)).toEqual({
        ok: false,
        message:
          'Pass devServer as a port or a name. Running: :3000 (next), :5173 (vite · feature-x).',
      });
    }
  });

  it('refuses a name several servers match, listing them, rather than picking one', () => {
    expect(chooseDevServer([NEXT, VITE, VITE_DOCS], 'vite')).toEqual({
      ok: false,
      message:
        '"vite" matches several dev servers: :5173 (vite · feature-x), :5174 (vite · docs). Pass devServer with the port.',
    });
    expect(chooseDevServer([NEXT, VITE, VITE_DOCS], 'docs')).toEqual({
      ok: true,
      url: VITE_DOCS.url,
    });
  });

  it('opens an unlisted port only when it is a real port number', () => {
    expect(chooseDevServer([], 99_999)).toMatchObject({ ok: false });
    expect(chooseDevServer([], 0)).toMatchObject({ ok: false });
  });
});

describe('listDevServers', () => {
  it('answers as soon as a server shows up and stops watching', async () => {
    let stopped = false;
    const watch: DevServerWatch = (_path, onServers) => {
      onServers([]);
      setTimeout(() => onServers([NEXT]), 5);
      return () => {
        stopped = true;
      };
    };
    await expect(listDevServers('/repo', watch, 1_000)).resolves.toEqual([NEXT]);
    expect(stopped).toBe(true);
  });

  it('answers with an empty list once the first scan has had time', async () => {
    const watch: DevServerWatch = (_path, onServers) => {
      onServers([]);
      return () => {};
    };
    await expect(listDevServers('/repo', watch, 10)).resolves.toEqual([]);
  });
});
