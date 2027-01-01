import type { ErrorEvent, EventHint } from '@sentry/electron/main';
import { describe, expect, it, vi } from 'vitest';
import { leaveMemoryOut } from './crash-report';

const BASE = 0x1_0000_0000;
const SECRET = 'made-up-8842';
type Dump = { crashedAt?: number; processor?: number; path?: string };

/** A dump as Crashpad lays it out: where it crashed, the program's files, and a piece of memory. */
function buildDump({ crashedAt = BASE + 0x1f2e, processor = 12, path }: Dump = {}): Buffer {
  const name = Buffer.from(path ?? '/Applications/Frink.app/Electron Framework', 'utf16le');
  const system = Buffer.alloc(56);
  system.writeUInt16LE(processor, 0);
  const registers = Buffer.alloc(912);
  registers.writeBigUInt64LE(BigInt(crashedAt), processor === 9 ? 248 : 264);
  const exception = Buffer.alloc(168);
  const modules = Buffer.alloc(4 + 108);
  const parts = [system, registers, exception, modules, Buffer.alloc(4), name, Buffer.from(SECRET)];
  const at: number[] = [];
  parts.reduce((end, part) => (at.push(end), end + part.length), 32 + 3 * 12);
  exception.writeUInt32LE(registers.length, 160);
  exception.writeUInt32LE(at[1], 164);
  modules.writeUInt32LE(1, 0);
  modules.writeBigUInt64LE(BigInt(BASE), 4);
  modules.writeUInt32LE(0x10000, 12);
  modules.writeUInt32LE(at[4], 24);
  parts[4].writeUInt32LE(name.length, 0);
  const head = Buffer.alloc(32 + 3 * 12);
  head.write('MDMP', 0, 'latin1');
  [0xa793, 3, 32].forEach((value, index) => head.writeUInt32LE(value, 4 + index * 4));
  [7, 6, 4].forEach((type, index) => {
    const part = [0, 2, 3][index];
    [type, parts[part].length, at[part]].forEach((value, field) =>
      head.writeUInt32LE(value, 32 + index * 12 + field * 4),
    );
  });
  return Buffer.concat([head, ...parts]);
}

function report(data: Uint8Array, extra: Partial<ErrorEvent> = {}) {
  const onFault = vi.fn();
  const event: ErrorEvent = {
    type: undefined,
    platform: 'native',
    tags: { 'event.process': 'renderer' },
    ...extra,
  };
  const hint: EventHint = {
    attachments: [{ attachmentType: 'event.minidump', filename: 'crash.dmp', data }],
  };
  leaveMemoryOut(event, hint, onFault);
  return { event, sent: JSON.stringify({ event, hint }), files: hint.attachments, onFault };
}

describe('leaveMemoryOut', () => {
  it('sends where it crashed, and nothing of the memory', () => {
    const { event, sent, files } = report(buildDump());
    expect(files).toEqual([]);
    expect(event.message).toBe('renderer crashed at Electron Framework+0x1f2e');
    expect(sent).not.toContain(SECRET);
    expect(sent).not.toContain('/Applications');
  });

  it('reads an Intel or Windows crash too', () => {
    const dump = buildDump({ processor: 9, path: 'C:\\Users\\sam\\Frink\\Frink.exe' });
    expect(report(dump).event.message).toBe('renderer crashed at Frink.exe+0x1f2e');
  });

  it.each([
    ['outside every program file', buildDump({ crashedAt: 0x10 }), 0],
    ['on a processor it does not know', buildDump({ processor: 5 }), 0],
    ['in a file cut short', buildDump().subarray(0, 300), 1],
    ['in a file that is no dump', Buffer.from('not a dump'), 1],
  ])('still reports a crash %s, without the file', (_where, dump, faults) => {
    const { event, files, onFault } = report(dump);
    expect(files).toEqual([]);
    expect(event.message).toBe('renderer crashed at an unknown place');
    // A file that can't be read is told of by itself.
    expect(onFault).toHaveBeenCalledTimes(faults);
  });

  it('tells the kind of page that crashed and not its address', () => {
    const contexts = { electron: { crashed_url: 'https://bank.example/account/12?name=sam' } };
    expect(report(buildDump(), { contexts }).event.contexts?.electron?.crashed_url).toBe('https');
  });

  it('leaves the site out of a page that ran out of memory, in its scripts and notes too', () => {
    const contexts = {
      electron: {
        'crashpad.ptype': 'renderer',
        'crashpad.url-chunk': 'https://bank.example/account',
        'crashpad.switch-1': '--user-data-dir=/Users/sam/Frink',
      },
    };
    const scripts = {
      'app:///out/index.js': 'app:///out/index.js',
      'file:///Users/sam/Frink.app/Contents/Resources/app.asar/out/a.js': 'app:///out/a.js',
      'HTTPS://bank.example/a.js': 'https',
      'https://bank.example/app.asar/account?id=12': 'https',
      'https://bank.example/app:///account': 'https',
      'file:///Users/sam/a.js?in=/app.asar/b.js': 'file',
      'app:///out/index.js?name=sam': 'app',
      'blob:https://bank.example/1': 'blob',
      'bank.example:443/a.js': 'other',
      'C:\\Users\\sam\\a.js': 'other',
      '/Users/sam/a.js': 'other',
    };
    const frames = Object.keys(scripts).map((at) => ({ filename: at, abs_path: at }));
    const exception = { values: [{ type: 'OutOfMemoryError', stacktrace: { frames } }] };
    const { event, sent } = report(buildDump(), { contexts, exception });
    expect(sent).not.toMatch(/bank|sam/);
    expect(event.contexts?.electron).toEqual({ 'crashpad.ptype': 'renderer' });
    const told = Object.values(scripts).map((at) => ({ filename: at, abs_path: at }));
    expect(frames).toEqual(told);
  });

  it('keeps the words of a crash that ran out of memory', () => {
    const exception = { values: [{ type: 'OutOfMemoryError' }] };
    expect(report(buildDump(), { exception }).event).toMatchObject({ exception });
    expect(report(buildDump(), { exception }).event.message).toBeUndefined();
  });

  it('leaves files out of any other report, and its words alone', () => {
    const { event, files } = report(Buffer.from(SECRET), { platform: 'node', message: 'failed' });
    expect(files).toEqual([]);
    expect(event.message).toBe('failed');
  });
});
