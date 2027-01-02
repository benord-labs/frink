import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPathWithinProject, isProcessRelative } from './path-check';

// The dev workspace path itself contains spaces ("Personal and learning"), so agents that
// copy a shell-escaped path (`/…/Personal\ and\ learning/…`) from a prior bash command into
// a Read tool's file_path would otherwise be flagged as reading an "external" path.
describe('isPathWithinProject', () => {
  let projectRoot: string;

  beforeEach(() => {
    // Prefix has a space on purpose so escaped/unescaped forms differ.
    projectRoot = realpathSync.native(mkdtempSync(join(tmpdir(), 'frink path ')));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('accepts a real in-project file', () => {
    const file = join(projectRoot, 'index.ts');
    writeFileSync(file, '// test');
    expect(isPathWithinProject(file, projectRoot)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')(
    'accepts a shell-escaped in-project path (backslash-escaped spaces)',
    () => {
      const file = join(projectRoot, 'index.ts');
      writeFileSync(file, '// test');
      const escaped = file.replace(/ /g, '\\ ');
      expect(escaped).toContain('\\ ');
      expect(isPathWithinProject(escaped, projectRoot)).toBe(true);
    },
  );

  it('rejects an absolute path outside the project', () => {
    expect(isPathWithinProject('/etc/hosts', projectRoot)).toBe(false);
  });

  it('rejects a traversal escape', () => {
    expect(isPathWithinProject(join(projectRoot, '../../etc/passwd'), projectRoot)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'does not let shell-escaping smuggle an outside path in',
    () => {
      // Unescapes to a path that still resolves outside the project → stays outside.
      expect(isPathWithinProject('/some other\\ dir/secret', projectRoot)).toBe(false);
    },
  );

  it('rejects a sibling directory that shares a name prefix (proj vs proj-evil)', () => {
    // Classic containment bug: startsWith must require a separator after the root.
    const evil = `${projectRoot}-evil`;
    mkdirSync(evil, { recursive: true });
    try {
      const file = join(evil, 'secret.ts');
      writeFileSync(file, '// x');
      expect(isPathWithinProject(file, projectRoot)).toBe(false);
    } finally {
      rmSync(evil, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')(
    'rejects an in-project symlink that escapes outside the project (incl. shell-escaped)',
    () => {
      const outside = realpathSync.native(mkdtempSync(join(tmpdir(), 'frink outside ')));
      try {
        const secret = join(outside, 'secret.ts');
        writeFileSync(secret, '// x');
        const link = join(projectRoot, 'link.ts');
        symlinkSync(secret, link);
        // realpath resolves the symlink to outside → not contained, via both forms.
        expect(isPathWithinProject(link, projectRoot)).toBe(false);
        expect(isPathWithinProject(link.replace(/ /g, '\\ '), projectRoot)).toBe(false);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    },
  );

  describe.skipIf(process.platform === 'win32')('paths with nothing at them yet', () => {
    let outside: string;
    beforeEach(() => {
      outside = realpathSync.native(mkdtempSync(join(tmpdir(), 'frink outside ')));
    });
    afterEach(() => rmSync(outside, { recursive: true, force: true }));

    it('counts a new file behind a link that leads out as outside', () => {
      symlinkSync(outside, join(projectRoot, 'assets'));
      symlinkSync(join(outside, 'missing'), join(projectRoot, 'dangling'));
      for (const name of ['assets/new.ts', 'assets/deep/new.ts', 'dangling', 'dangling/new.ts'])
        expect(isPathWithinProject(join(projectRoot, name), projectRoot), name).toBe(false);
    });

    it('counts a new file as inside a project opened through a link', () => {
      const linkRoot = join(outside, 'project-link');
      symlinkSync(projectRoot, linkRoot);
      expect(isPathWithinProject(join(linkRoot, 'src/new.ts'), linkRoot)).toBe(true);
      expect(isPathWithinProject(join(projectRoot, 'src/new.ts'), linkRoot)).toBe(true);
    });
  });

  it.runIf(process.platform === 'darwin')('treats /tmp and /private/tmp as one folder', () => {
    const real = mkdtempSync('/private/tmp/frink-path-');
    const short = real.replace('/private', '');
    writeFileSync(join(real, 'old.ts'), '// x');
    try {
      for (const name of ['old.ts', 'src/new.ts']) {
        expect(isPathWithinProject(join(short, name), real), name).toBe(true);
        expect(isPathWithinProject(join(real, name), short), name).toBe(true);
      }
    } finally {
      rmSync(real, { recursive: true, force: true });
    }
  });

  // Some Windows drives, such as RAM disks, refuse to give any real path.
  it('compares text when the project has no real path', () => {
    const file = join(projectRoot, 'index.ts');
    writeFileSync(file, '// x');
    const native = vi.spyOn(realpathSync, 'native').mockImplementation(() => {
      throw Object.assign(new Error('illegal operation on a directory'), { code: 'EISDIR' });
    });
    try {
      expect(isPathWithinProject(file, projectRoot)).toBe(true);
      expect(isPathWithinProject(join(projectRoot, 'src/new.ts'), projectRoot)).toBe(true);
      expect(isPathWithinProject(`${projectRoot}-evil/new.ts`, projectRoot)).toBe(false);
    } finally {
      native.mockRestore();
    }
  });

  // These resolve in whichever process opens them, so Frink's answer is not the agent's.
  describe.skipIf(process.platform === 'win32')('process-relative paths', () => {
    let fd = -1;
    let file = '';
    beforeEach(() => {
      file = join(projectRoot, 'open.ts');
      writeFileSync(file, '// x');
      fd = openSync(file, 'r');
    });
    afterEach(() => closeSync(fd));

    it('counts every spelling of an open project file as outside', () => {
      const spellings = [
        `/proc/self/fd/${fd}`,
        `/proc/thread-self/fd/${fd}`,
        `/proc/${process.pid}/fd/${fd}`,
        `/proc/${process.pid}/root${file}`,
        `/dev/fd/${fd}`,
        '/dev/stdin',
      ];
      for (const spelling of spellings)
        expect(isPathWithinProject(spelling, projectRoot)).toBe(false);
    });

    it('counts /proc/self/cwd as outside while Frink runs in the project', () => {
      const before = process.cwd();
      process.chdir(projectRoot);
      try {
        expect(isPathWithinProject('/proc/self/cwd/open.ts', projectRoot)).toBe(false);
      } finally {
        process.chdir(before);
      }
    });

    it('counts a project link into /proc or /dev/fd as outside, however it is reached', () => {
      symlinkSync(`/proc/self/fd/${fd}`, join(projectRoot, 'proc.ts'));
      symlinkSync('/dev/fd', join(projectRoot, 'fds'));
      symlinkSync('proc.ts', join(projectRoot, 'hop.ts'));
      symlinkSync('open.ts', join(projectRoot, 'alias.ts'));
      for (const name of ['proc.ts', `fds/${fd}`, 'hop.ts']) {
        expect(isPathWithinProject(join(projectRoot, name), projectRoot)).toBe(false);
      }
      expect(isPathWithinProject('alias.ts', projectRoot)).toBe(true);
    });

    it('follows .. on the real folders, after a link too', () => {
      const up = '/..'.repeat(projectRoot.split('/').length);
      expect(isProcessRelative(`${projectRoot}${up}/proc/self/cwd/x`)).toBe(true);
      symlinkSync('/usr', join(projectRoot, 'usr'));
      expect(isPathWithinProject('usr/../proc/self/cwd', projectRoot)).toBe(false);
    });
  });
});
