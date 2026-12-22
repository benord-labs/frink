import { describe, expect, it } from 'vitest';
import { ENGINES, localFilesFor } from './files';
import { LOCAL_VOICES } from './voices';

const systems = ['darwin', 'linux', 'win32'];
const builds = systems.flatMap((platform) => [
  { platform, arch: 'x64' },
  { platform, arch: 'arm64' },
]);

describe('localFilesFor', () => {
  it.each(builds)('pins every file for $platform $arch', ({ platform, arch }) => {
    const files = localFilesFor({ platform, arch, glibc: '2.28' });
    if ('reason' in files) throw new Error(files.reason);
    const library = { darwin: '.dylib', linux: '.so.0.1.0', win32: '.dll' }[platform];
    expect(files.engine.library.endsWith(library ?? 'none')).toBe(true);
    for (const file of [files.engine, files.model, files.pronunciation]) {
      expect(file.url).toMatch(/^https:\/\//);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size).toBeGreaterThan(1e6);
    }
  });

  it('gives each build its own archive', () => {
    const engines = [...ENGINES.values()];
    expect(engines).toHaveLength(builds.length);
    expect(new Set(engines.map((engine) => engine.sha256)).size).toBe(builds.length);
    expect(new Set(engines.map((engine) => engine.url)).size).toBe(builds.length);
  });

  it('says why a computer cannot run the voice', () => {
    const reasonFor = (host: Parameters<typeof localFilesFor>[0]) => {
      const files = localFilesFor(host);
      return 'reason' in files ? files.reason : null;
    };
    expect(reasonFor({ platform: 'freebsd', arch: 'x64' })).toContain('no version of this voice');
    expect(reasonFor({ platform: 'linux', arch: 'x64', glibc: '2.27' })).toContain('glibc 2.28');
    expect(reasonFor({ platform: 'linux', arch: 'x64' })).toContain('glibc 2.28');
    expect(reasonFor({ platform: 'linux', arch: 'x64', glibc: '2.39' })).toBeNull();
  });
});

describe('LOCAL_VOICES', () => {
  it('names each of the model’s 41 voices once', () => {
    expect(new Set(LOCAL_VOICES.map(({ id }) => id)).size).toBe(41);
    expect(LOCAL_VOICES[0]).toEqual({
      id: 'af_heart',
      name: 'Heart',
      detail: 'American English, female',
    });
  });
});
