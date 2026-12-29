import { expect, it, vi } from 'vitest';
import type { PageRequest } from '../../../modules/app-server';
import type { AppAnswer, AskApp } from './ask';
import { createAppLink } from './link';
import { ApiError, linkLost } from '../relay/error';

const request = (id: number, more: Partial<PageRequest> = {}): PageRequest => ({
  id,
  method: 'GET',
  path: `/${id}`,
  headers: [],
  ...more,
});
const PAGE = { headers: [['sec-fetch-dest', 'document']] } satisfies Partial<PageRequest>;

/** A link whose requests the test answers itself. */
function harness() {
  const asked: {
    to: string;
    path: string;
    answer: AppAnswer;
    signal: AbortSignal;
    done: () => void;
    fail: (error: Error) => void;
  }[] = [];
  const ask: AskApp = ({ id, origin, path }, _body, answer, signal) =>
    new Promise((resolve, reject) => {
      asked.push({ to: `${id} ${origin}`, path, answer, signal, done: resolve, fail: reject });
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const said: unknown[] = [];
  const server = {
    body: () => new Uint8Array(),
    begin: (id: number, status: number) => said.push([id, status]),
    write: (id: number, bytes: Uint8Array) => said.push([id, new TextDecoder().decode(bytes)]),
    end: (id: number, complete: boolean) => said.push([id, complete ? 'end' : 'cut']),
  };
  const listener = { answered: vi.fn(), failed: vi.fn() };
  const link = createAppLink(
    { id: 'stockroom', origin: 'http://127.0.0.1:4100' },
    server,
    ask,
    listener,
  );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { link, asked, said, listener, settle };
}

it('passes an answer on as it comes', async () => {
  const { link, asked, said, listener, settle } = harness();
  link.receive(request(1));
  expect(asked[0].to).toBe('stockroom http://127.0.0.1:4100');
  asked[0].answer.onHead({ status: 201, headers: [] });
  // A live feed never ends, so its first word has to do.
  expect(listener.answered).toHaveBeenCalledOnce();
  asked[0].answer.onBody(new TextEncoder().encode('first'));
  expect(said).toEqual([
    [1, 201],
    [1, 'first'],
  ]);
  asked[0].done();
  await settle();
  expect(said.at(-1)).toEqual([1, 'end']);
});

it('leaves room for Frink’s own requests, and gets to the rest in order', async () => {
  const { link, asked, settle } = harness();
  for (let id = 1; id <= 8; id++) link.receive(request(id));
  expect(asked.map(({ path }) => path)).toEqual(['/1', '/2', '/3', '/4', '/5']);
  link.drop(6);
  asked[1].done();
  await settle();
  expect(asked.map(({ path }) => path).slice(5)).toEqual(['/7']);
  link.drop(1);
  expect(asked[0].signal.aborted).toBe(true);
  await settle();
  expect(asked.map(({ path }) => path).slice(5)).toEqual(['/7', '/8']);
});

it('keeps the page and what was typed in it when a save gets no answer', async () => {
  const { link, asked, said, listener, settle } = harness();
  link.receive(request(1, { method: 'POST', ...PAGE }));
  asked[0].fail(linkLost());
  await settle();
  expect(said).toEqual([
    [1, 204],
    [1, 'end'],
  ]);
  expect(listener.failed).toHaveBeenCalledWith({ message: null });
});

it('tells the page’s own code about a failure, and says why the app gave none', async () => {
  const { link, asked, said, listener, settle } = harness();
  link.receive(request(1));
  asked[0].fail(new ApiError("Stockroom isn't running.", 503));
  await settle();
  expect(said[0]).toEqual([1, 503]);
  expect(listener.failed).toHaveBeenCalledWith({ message: "Stockroom isn't running." });
});

it('never passes a cut-off answer for a whole one', async () => {
  const { link, asked, said, settle } = harness();
  link.receive(request(1));
  asked[0].answer.onHead({ status: 200, headers: [] });
  asked[0].fail(linkLost());
  await settle();
  expect(said.at(-1)).toEqual([1, 'cut']);
});

it('says nothing of requests the page or the screen gave up on', async () => {
  const { link, said, listener, settle } = harness();
  for (let id = 1; id <= 7; id++) link.receive(request(id));
  link.stop();
  await settle();
  expect(said).toEqual([]);
  expect(listener.failed).not.toHaveBeenCalled();
});
