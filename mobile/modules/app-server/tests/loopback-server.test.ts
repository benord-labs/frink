import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { type IncomingHttpHeaders, request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SECRET = 'a'.repeat(64);
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The phone's own server, built for this Mac: the one place that keeps other apps on the phone out. */
describe.runIf(process.platform === 'darwin')('the server the web view asks', () => {
  let folder = '';
  let running: ChildProcess;
  let port = 0;
  let key = '';

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'app-server-'));
    const sources = ['main.swift', '../ios/LoopbackServer.swift', '../ios/PageConnection.swift'];
    const program = join(folder, 'server');
    execFileSync('swiftc', ['-o', program, ...sources.map(at)], { stdio: 'inherit' });
    running = spawn(program, [SECRET], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [line] = await once(running.stdout!, 'data');
    port = Number(String(line));
    // 0 when a server that was stopped early never said so.
    expect(port).toBeGreaterThan(0);
    key = `frink_${port}=${SECRET}`;
  }, 120_000);
  afterAll(() => {
    running?.kill();
    rmSync(folder, { recursive: true, force: true });
  });

  type Asked = { method?: string; headers?: Record<string, string>; body?: string };
  const ask = (path: string, { method = 'GET', headers = {}, body }: Asked = {}) =>
    new Promise<{ status?: number; headers: IncomingHttpHeaders; text: string }>(
      (resolve, reject) => {
        const sending = request({ host: '127.0.0.1', port, path, method, headers, agent: false });
        sending.on('error', reject).on('response', (answer) => {
          let text = '';
          answer.on('data', (chunk) => (text += chunk)).on('error', reject);
          answer.on('end', () =>
            resolve({ status: answer.statusCode, headers: answer.headers, text }),
          );
        });
        sending.end(body);
      },
    );

  it('answers nobody without the key', async () => {
    for (const cookie of [
      '',
      'theme=dark',
      `frink_${port}=`,
      `frink_${port}=${'b'.repeat(64)}`,
      `frink_1=${SECRET}`,
      `x${key}`,
    ])
      expect(await ask('/', { headers: { cookie } })).toMatchObject({ status: 403, text: '' });
    for (const path of ['/__frink/', '/__frink/wrong/', `/__frink/${SECRET}`])
      expect((await ask(path, { headers: { cookie: key } })).status).toBe(403);
  });

  it('gives the key to whoever opens the secret address, for this phone alone', async () => {
    const opened = await ask(`/__frink/${SECRET}/item?id=4`);
    expect(opened).toMatchObject({ status: 302, headers: { location: '/item?id=4' } });
    expect(opened.headers['set-cookie']).toEqual([`${key}; Path=/; HttpOnly; SameSite=Strict`]);
  });

  it('passes a request on whole, with every key left out', async () => {
    const cookie = `theme=dark; ${key}; frink_1=old; user=4`;
    const headers = { cookie, origin: `http://127.0.0.1:${port}` };
    const { status, text } = await ask('/save?a=1', { method: 'POST', headers, body: 'blue' });
    expect(status).toBe(200);
    const said = JSON.parse(text);
    expect(said).toMatchObject({ method: 'POST', path: '/save?a=1', bytes: 4 });
    expect(said.headers.cookie).toBe('theme=dark; user=4');
    expect((await ask('/', { headers: { cookie: key } })).text).not.toContain('cookie');
  });

  it('refuses another site’s page, but not a form whose page names no origin', async () => {
    const from = (origin: string) => ask('/', { method: 'POST', headers: { cookie: key, origin } });
    expect((await from('null')).status).toBe(200);
    for (const origin of ['https://elsewhere.example', `http://127.0.0.1:${port + 1}`])
      expect((await from(origin)).status).toBe(403);
    expect((await ask('/', { method: 'POST', headers: { origin: 'null' } })).status).toBe(403);
  });

  it('refuses before it takes in a body, and one that is too big', async () => {
    const head = (cookie: string, length: number) =>
      `POST / HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nContent-Length: ${length}\r\n\r\n`;
    for (const [said, status] of [
      [head('', 1000), 403],
      [head(key, 21 * 1024 * 1024), 413],
    ] as const) {
      const socket = connect(port, '127.0.0.1');
      // Only the head is sent, so an answer means the body was not waited for.
      socket.write(said);
      const [answer] = await once(socket, 'data');
      expect(String(answer)).toMatch(`HTTP/1.1 ${status}`);
      socket.destroy();
    }
  });

  it('refuses a head that is too long, even one that comes all at once', async () => {
    for (const end of ['', '\r\n\r\n']) {
      const socket = connect(port, '127.0.0.1');
      socket.write(`GET / HTTP/1.1\r\nCookie: ${key}\r\nX-Long: ${'x'.repeat(70 * 1024)}${end}`);
      const [answer] = await once(socket, 'data');
      expect(String(answer)).toMatch('HTTP/1.1 431');
      socket.destroy();
    }
  });

  it('never passes a cut-off answer for a whole one', async () => {
    await expect(ask('/cut', { headers: { cookie: key } })).rejects.toThrow();
  });
});
