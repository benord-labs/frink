#!/usr/bin/env node
/**
 * Publish gate: every packaged Frink must have Electron's debugging mode off. With one of these on,
 * any program on the computer can start the installed app as plain Node or attach to it, and so read
 * the logins and cookies the system's key store gives to Frink alone.
 *
 * Reads the packaged bytes: `build.electronFuses` in package.json is only what was asked for.
 * The layout is Electron's: a fixed marker, a version byte, a count byte, then one byte per switch.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const MARKER = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const OFF = '0'.charCodeAt(0);
/** Place of each switch in version 1 of the layout. */
const MUST_BE_OFF = { RunAsNode: 0, NodeOptions: 2, NodeCliInspect: 3 };

/** The switches that are not off, once for every copy of the layout; null when there is none. */
export function openFuses(bytes) {
  const found = [];
  let copies = 0;
  for (let at = bytes.indexOf(MARKER); at !== -1; at = bytes.indexOf(MARKER, at + 1)) {
    const start = at + MARKER.length;
    // The marker also stands alone, as text.
    if (bytes[start] !== 1) continue;
    copies += 1;
    for (const [name, place] of Object.entries(MUST_BE_OFF)) {
      if (bytes[start + 2 + place] !== OFF) found.push(name);
    }
  }
  return copies === 0 ? null : found;
}

/** Electron's own program in every unpacked app: a framework on a Mac, the app itself elsewhere. */
function electronPrograms(releaseDir) {
  const programs = [];
  const walk = (dir, isAppRoot) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, false);
      else if (entry.isFile() && entry.name === 'Electron Framework') programs.push(path);
      else if (entry.isFile() && isAppRoot && /^frink(\.exe)?$/i.test(entry.name)) {
        programs.push(path);
      }
    }
  };
  for (const entry of readdirSync(releaseDir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(join(releaseDir, entry.name), true);
  }
  return programs;
}

export function assertPackagedFuses(releaseDir) {
  const programs = electronPrograms(releaseDir);
  const errors = programs.flatMap((path) => {
    const open = openFuses(readFileSync(path));
    if (open?.length === 0) return [];
    const why = open ? `${[...new Set(open)].join(', ')} still on` : 'no switches found in it';
    return [`${relative(releaseDir, path)}: ${why}`];
  });
  if (programs.length === 0) errors.push(`no packaged Frink under ${releaseDir}`);
  if (errors.length > 0) {
    throw new Error(`[assert-packaged-fuses] REFUSING TO PUBLISH:\n  ${errors.join('\n  ')}`);
  }
  console.log(`[assert-packaged-fuses] OK: debugging mode is off in ${programs.length} app(s)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assertPackagedFuses(process.argv[2] ?? 'release');
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
