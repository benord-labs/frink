import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createElevenLabs } from './elevenlabs';

type Asked = { url: string; key: unknown; body: string };
type Answer = { status: number; body: string | Buffer };

let server: http.Server;
let api: ReturnType<typeof createElevenLabs>;
let asked: Asked[];
let answers: Answer[];

beforeAll(async () => {
  server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    asked.push({ url: request.url ?? '', key: request.headers['xi-api-key'], body });
    const answer = answers.shift() ?? { status: 500, body: '' };
    response.writeHead(answer.status).end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  // SAFETY: a server listening on a TCP port reports an AddressInfo.
  api = createElevenLabs(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => server.close());
beforeEach(() => {
  asked = [];
  answers = [];
});

const job = { text: 'Hello.', voice: null, speed: 1.5 };
const speak = () => api.speak('secret-key', job, new AbortController().signal);

describe('ElevenLabs', () => {
  it('asks for 24 kHz audio of the sentence, within the speeds it reads at', async () => {
    answers = [{ status: 200, body: Buffer.from([1, 0, 2, 0]) }];
    const speech = await speak();
    expect([...new Int16Array(speech.pcm)]).toEqual([1, 2]);
    expect(speech).toMatchObject({ sampleRate: 24_000, speed: 1.2 });
    expect(asked[0]).toMatchObject({
      url: '/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/stream?output_format=pcm_24000',
      key: 'secret-key',
    });
    expect(JSON.parse(asked[0].body)).toEqual({
      text: 'Hello.',
      model_id: 'eleven_v4_turbo',
      voice_settings: { speed: 1.2 },
    });
  });

  it('lists every page of voices', async () => {
    const page = (voices: object[], next: string | null) => ({
      status: 200,
      body: JSON.stringify({ voices, next_page_token: next }),
    });
    answers = [
      page([{ voice_id: 'a', name: 'Ann', labels: { accent: 'british', gender: 'female' } }], 'p2'),
      page([{ voice_id: 'b', name: 'Mine' }], null),
    ];
    expect(await api.voices('secret-key')).toEqual([
      { id: 'a', name: 'Ann', detail: 'british, female' },
      { id: 'b', name: 'Mine', detail: null },
    ]);
    expect(asked[1].url).toBe('/v2/voices?page_size=100&next_page_token=p2');
  });

  it.each([
    [401, 'invalid_api_key', 'did not accept your key'],
    [401, 'quota_exceeded', 'credits are used up'],
    [402, 'insufficient_credits', 'credits are used up'],
    [403, 'model_access_denied', 'plan or key does not allow this voice'],
    [404, 'voice_not_found', 'no longer has this voice'],
    [429, 'rate_limit_exceeded', 'Wait a minute'],
    [500, 'server_error', 'Try again in a few minutes'],
  ])('turns %i %s into a sentence that says what to do', async (status, code, sentence) => {
    answers = [{ status, body: JSON.stringify({ detail: { status: code, message: 'raw' } }) }];
    await expect(speak()).rejects.toThrow(sentence);
  });

  it('copes with a failure that is not JSON, and with no connection', async () => {
    answers = [{ status: 401, body: '<html>' }];
    await expect(speak()).rejects.toThrow('did not accept your key');
    const offline = createElevenLabs('http://127.0.0.1:1');
    await expect(offline.voices('secret-key')).rejects.toThrow('Could not reach ElevenLabs');
  });
});
