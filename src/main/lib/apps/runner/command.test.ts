import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { nodeCommand } from '../test-app';
import { AppOutput, missingProgram, startCommand } from './command';

const TOKEN = 'the-secret-token-0123456789';

/** Runs a line to its end; `code` is how it exited. */
async function run(line: string) {
  const output = new AppOutput();
  const env = { PATH: process.env.PATH ?? '' };
  const command = await startCommand(line, { cwd: tmpdir(), env, output });
  const code = await command.ended;
  await command.stop();
  return { code, output };
}

describe('the output of an app', () => {
  it('has both streams as plain text, with a token hidden that came in two parts', async () => {
    const script = [
      `process.stdout.write('\\x1b[31mred\\x1b[0m\\x07\\r\\n')`,
      `process.stdout.write('token the-secret-')`,
      `setTimeout(() => { process.stdout.write('token-0123456789\\n'); console.error('oops') }, 50)`,
    ].join(';');
    const { code, output } = await run(nodeCommand(`-e ${JSON.stringify(script)}`));
    expect(code).toBe(0);
    expect(output.read(TOKEN).split('\n').sort()).toEqual(['oops', 'red', 'token [hidden]']);
  });

  it('keeps only the end, without the half line the cut left', () => {
    const output = new AppOutput();
    const long = 'x'.repeat(15_980);
    output.add(`${TOKEN}\n${long}`);
    expect(output.read(TOKEN)).toBe(long);
    output.add(`\n${'y'.repeat(20_000)}`);
    expect(output.read(TOKEN)).toBe('');
  });

  it('shows the last 40 lines, and none from before it was cleared', () => {
    const output = new AppOutput();
    output.add('before\n');
    output.clear();
    for (let line = 1; line <= 100; line++) output.add(`${line}\n`);
    const lines = output.read(null).split('\n');
    expect([lines.length, lines[0], lines.at(-1)]).toEqual([40, '61', '100']);
  });
});

describe('a program that is not on this computer', () => {
  it('is named from what the real shell says', async () => {
    const { code, output } = await run('frink-no-such-program --flag');
    expect(code).toBe(127);
    expect(missingProgram(output.read(null), code)).toBe('frink-no-such-program');
  });

  it.each([
    ['/bin/sh: bun: command not found', 127, 'bun'],
    ['/bin/sh: line 1: bun: command not found', 1, 'bun'],
    ['bun: command not found: vite', 1, 'vite'],
    ['zsh:1: command not found: pnpm', 127, 'pnpm'],
    ['/bin/sh: 1: python3.12: not found', 127, 'python3.12'],
    ['sh: next: not found', 1, 'next'],
    ['./start.sh: No such file or directory', 127, ''],
    [`${'a'.repeat(41)}: command not found`, 127, ''],
    ['user: not found', 1, null],
    ['Error: listen EADDRINUSE', 1, null],
    ['', null, null],
  ])('%s (exit code %s)', (output, code, program) => {
    expect(missingProgram(output, code)).toBe(program);
  });
});

it('reports a command whose folder is gone as one that did not start', async () => {
  const output = new AppOutput();
  const command = await startCommand('true', { cwd: '/no/such/folder', env: {}, output });
  expect(command.pid).toBeUndefined();
  expect(await command.ended).toBeNull();
  await command.stop();
});
