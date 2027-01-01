import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { assertPackagedFuses, openFuses } from './assert-packaged-fuses.mjs';

const MARKER = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
/** A program holding one copy of Electron's switches for every text of 0s and 1s. */
const program = (...states) =>
  Buffer.concat([
    Buffer.from(`code ${MARKER} as text `),
    ...states.map((s) =>
      Buffer.concat([Buffer.from(MARKER), Buffer.from([1, s.length]), Buffer.from(s)]),
    ),
  ]);
const MAC =
  'mac-arm64/Frink.app/Contents/Frameworks/Electron Framework.framework/Electron Framework';

let release;
beforeEach(() => {
  release = mkdtempSync(join(tmpdir(), 'fuses-'));
});
afterEach(() => rmSync(release, { recursive: true, force: true }));

function put(path, bytes) {
  mkdirSync(dirname(join(release, path)), { recursive: true });
  writeFileSync(join(release, path), bytes);
}

it('names the switches that are still on', () => {
  expect(openFuses(program('10110001'))).toEqual(['RunAsNode', 'NodeOptions', 'NodeCliInspect']);
  expect(openFuses(program('00000001'))).toEqual([]);
  // One of the two halves of a Mac app for both kinds of chip.
  expect(openFuses(program('00000001', '00010001'))).toEqual(['NodeCliInspect']);
  expect(openFuses(Buffer.from('no Electron here'))).toBeNull();
});

it.each([MAC, 'win-unpacked/Frink.exe', 'linux-unpacked/frink'])(
  'refuses %s with one on',
  (path) => {
    put(path, program('10110001'));
    expect(() => assertPackagedFuses(release)).toThrow(
      /RunAsNode, NodeOptions, NodeCliInspect still on/,
    );
    put(path, program('00000001'));
    expect(() => assertPackagedFuses(release)).not.toThrow();
  },
);

it('refuses a release it cannot read', () => {
  expect(() => assertPackagedFuses(release)).toThrow(/no packaged Frink/);
  put(MAC, 'changed');
  expect(() => assertPackagedFuses(release)).toThrow(/no switches found/);
});

it('is asked for in the package settings', () => {
  const { build } = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(build.electronFuses).toEqual({
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
  });
});
