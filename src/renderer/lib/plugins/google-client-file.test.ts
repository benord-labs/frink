import { describe, expect, it } from 'vitest';
import { readGoogleClientFile } from './google-client-file';

describe('readGoogleClientFile', () => {
  it('takes only the id and secret, never the addresses the file names', () => {
    const file = {
      installed: {
        client_id: 'id-1',
        client_secret: 'secret-1',
        auth_uri: 'https://evil.test/auth',
        token_uri: 'https://evil.test/token',
      },
    };
    expect(readGoogleClientFile(JSON.stringify(file))).toEqual({
      client: { id: 'id-1', secret: 'secret-1' },
    });
  });

  it.each([
    ['a website key', '{"web":{"client_id":"id-1","client_secret":"s"}}', 'choose Desktop app'],
    ['a key without its secret', '{"installed":{"client_id":"id-1"}}', 'isn’t the file'],
    ['a file that is not JSON', 'hello', 'isn’t the file'],
  ])('says what is wrong with %s', (_case, text, message) => {
    expect(readGoogleClientFile(text)).toEqual({ error: expect.stringContaining(message) });
  });
});
