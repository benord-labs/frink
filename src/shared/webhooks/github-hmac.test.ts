import { describe, expect, it } from 'vitest';
import { buildGithubSignature, verifyGithubSignatureHeader } from './github-hmac';

describe('github-hmac utils', () => {
  it('verifies valid signatures', () => {
    const body = JSON.stringify({ hello: 'world' });
    const secret = 'test-secret';
    const signature = buildGithubSignature(secret, body);

    expect(verifyGithubSignatureHeader(signature, secret, body)).toBe(true);
    expect(verifyGithubSignatureHeader(signature, `${secret}-wrong`, body)).toBe(false);
    expect(verifyGithubSignatureHeader(null, secret, body)).toBe(false);
  });
});
