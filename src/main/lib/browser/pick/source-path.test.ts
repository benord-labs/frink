import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectSourcePath } from './source-path';

const POSIX_ROOT = '/work/shop';
const posixFiles = new Set(['/work/shop/src/App.tsx', '/work/shop/app/page.tsx']);
const posix = { pathApi: path.posix, isFile: (file: string) => posixFiles.has(file) };

const WIN_ROOT = 'C:\\Users\\ada\\shop';
const winFiles = new Set(['c:\\users\\ada\\shop\\src\\app.tsx']);
const win = { pathApi: path.win32, isFile: (file: string) => winFiles.has(file.toLowerCase()) };

describe('projectSourcePath', () => {
  it.each([
    ['an absolute path', '/work/shop/src/App.tsx', 'src/App.tsx'],
    [
      'a Vite module URL with a cache-buster',
      'http://localhost:5173/src/App.tsx?t=1714',
      'src/App.tsx',
    ],
    ['a Vite /@fs/ URL', 'http://127.0.0.1:5173/@fs/work/shop/src/App.tsx', 'src/App.tsx'],
    ['a project-relative path', 'src/App.tsx', 'src/App.tsx'],
    [
      'a Next.js webpack-internal URL',
      'webpack-internal:///(app-pages-browser)/./app/page.tsx',
      'app/page.tsx',
    ],
    ['a webpack:// source', 'webpack://_N_E/./app/page.tsx', 'app/page.tsx'],
  ])('maps %s into the project', (_name, raw, expected) => {
    expect(projectSourcePath(raw, POSIX_ROOT, posix)).toBe(expected);
  });

  it.each([
    ['a file outside the project', '/etc/passwd'],
    ['a path climbing out of the project', 'src/../../../etc/passwd'],
    ['a project path that is not a file on disk', 'http://localhost:5173/src/Missing.tsx'],
    ['a bundled chunk', 'http://localhost:3000/_next/static/chunks/app_page.js'],
  ])('rejects %s', (_name, raw) => {
    expect(projectSourcePath(raw, POSIX_ROOT, posix)).toBeNull();
  });

  it.each([
    ['a drive path with backslashes', 'C:\\Users\\ada\\shop\\src\\App.tsx'],
    ['a drive path with forward slashes', 'c:/users/ada/shop/src/App.tsx'],
    ['a file:// URL', 'file:///C:/Users/ada/shop/src/App.tsx'],
    ['a Vite /@fs/ URL', 'http://localhost:5173/@fs/C:/Users/ada/shop/src/App.tsx?v=3'],
  ])('maps Windows %s into the project', (_name, raw) => {
    expect(projectSourcePath(raw, WIN_ROOT, win)).toBe('src/App.tsx');
  });

  it('rejects a Windows path on another drive or outside the project', () => {
    expect(projectSourcePath('D:\\shop\\src\\App.tsx', WIN_ROOT, win)).toBeNull();
    expect(projectSourcePath('C:\\Users\\ada\\other\\App.tsx', WIN_ROOT, win)).toBeNull();
  });
});
