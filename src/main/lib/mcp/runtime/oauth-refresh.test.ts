import { afterEach, describe, expect, it, vi } from 'vitest';
import { OAuthGrantRejectedError, refreshOAuthThroughSdk } from './oauth-refresh';

const MCP_URL = 'https://mcp.vendor.test/mcp';
const AS = 'https://auth.vendor.test';
const input = {
  url: MCP_URL,
  oauth: { accessToken: 'old', refreshToken: 'r-old', clientId: 'client-1', expiresAt: Date.now() - 1 },
};

type Recorded = { url: string; body: string };

/** The vendor over global fetch: protected-resource metadata on the MCP host, the authorization server elsewhere. */
function mockVendor(token: (body: string) => Response, authMethods = ['none']) {
  const calls: Recorded[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (rawInput, init) => {
    const url = String(rawInput instanceof Request ? rawInput.url : rawInput);
    const body = init?.body === undefined ? '' : String(init.body);
    calls.push({ url, body });
    if (url.startsWith('https://mcp.vendor.test/.well-known/oauth-protected-resource')) {
      return Response.json({ resource: MCP_URL, authorization_servers: [AS] });
    }
    if (url.startsWith(`${AS}/.well-known/`)) {
      return Response.json({
        issuer: AS,
        authorization_endpoint: `${AS}/authorize`,
        token_endpoint: `${AS}/token`,
        registration_endpoint: `${AS}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: authMethods,
      });
    }
    if (url === `${AS}/token`) return token(body);
    return new Response('unexpected', { status: 500 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('refreshOAuthThroughSdk', () => {
  it('renews through the discovered token endpoint on another host and keeps an unrotated refresh token', async () => {
    const calls = mockVendor(() => Response.json({ access_token: 'new', token_type: 'bearer', expires_in: 60 }));
    await expect(refreshOAuthThroughSdk(input)).resolves.toMatchObject({
      accessToken: 'new',
      refreshToken: 'r-old',
      expiresAt: expect.any(Number),
    });
    const token = calls.find((c) => c.url === `${AS}/token`);
    expect(token?.body).toContain('grant_type=refresh_token');
    expect(token?.body).toContain('client_id=client-1');
    expect(token?.body).not.toContain('client_secret');
  });

  it("renews a Google sign-in with the app's secret", async () => {
    vi.stubEnv('MAIN_VITE_GOOGLE_CLIENT_ID', input.oauth.clientId);
    vi.stubEnv('MAIN_VITE_GOOGLE_CLIENT_SECRET', 'google-secret');
    try {
      const calls = mockVendor(() => Response.json({ access_token: 'new', token_type: 'bearer' }), ['client_secret_post']);
      await expect(refreshOAuthThroughSdk(input)).resolves.toMatchObject({ accessToken: 'new' });
      expect(calls.find((c) => c.url === `${AS}/token`)?.body).toContain('client_secret=google-secret');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { build: 'a newer Google app', clientId: 'new.apps.googleusercontent.com', reconnect: true },
    { build: 'no Google app', clientId: '', reconnect: false },
  ])('in a build with $build, a sign-in from an older Google app needs reconnecting: $reconnect', async ({ clientId, reconnect }) => {
    vi.stubEnv('MAIN_VITE_GOOGLE_CLIENT_ID', clientId);
    try {
      const calls = mockVendor(() => Response.json({ error: 'invalid_request', error_description: 'client_secret is missing.' }, { status: 400 }));
      const old = { ...input, oauth: { ...input.oauth, clientId: 'old.apps.googleusercontent.com' } };
      const failure = await refreshOAuthThroughSdk(old).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof OAuthGrantRejectedError).toBe(reconnect);
      expect(calls.some((c) => c.url === `${AS}/token`)).toBe(!reconnect);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('takes a rotated refresh token when the vendor issues one', async () => {
    mockVendor(() => Response.json({ access_token: 'new', token_type: 'bearer', refresh_token: 'r-new' }));
    await expect(refreshOAuthThroughSdk(input)).resolves.toMatchObject({ refreshToken: 'r-new', expiresAt: undefined });
  });

  it('never opens a browser or registers a client when the vendor rejects the grant', async () => {
    const calls = mockVendor(() =>
      Response.json({ error: 'invalid_grant', error_description: 'revoked' }, { status: 400 }),
    );
    await expect(refreshOAuthThroughSdk(input)).rejects.toBeInstanceOf(OAuthGrantRejectedError);
    expect(calls.some((c) => c.url === `${AS}/register`)).toBe(false);
    expect(calls.some((c) => c.url.startsWith(`${AS}/authorize`))).toBe(false);
  });

  it.each(['invalid_client', 'deleted_client', 'disabled_client'])('reads a refused client (%s) as a refused grant, without registering a new client', async (error) => {
    const calls = mockVendor(() => Response.json({ error, error_description: 'unknown client' }, { status: 401 }));
    await expect(refreshOAuthThroughSdk(input)).rejects.toBeInstanceOf(OAuthGrantRejectedError);
    expect(calls.some((c) => c.url === `${AS}/register`)).toBe(false);
  });

  it('surfaces a vendor outage as a failure, leaving the caller to keep the stored credential', async () => {
    mockVendor(() => new Response('down', { status: 503 }));
    const outage = await refreshOAuthThroughSdk(input).catch((error: unknown) => error);
    expect(outage).toBeInstanceOf(Error);
    expect(outage).not.toBeInstanceOf(OAuthGrantRejectedError);
  });
});
