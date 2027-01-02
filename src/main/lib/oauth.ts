import { createHash, randomBytes } from 'node:crypto';
import { URL } from 'node:url';

// Regex constants
const MCP_SUFFIX_REGEX = /(mcp|sse)\/?$/;
const TRAILING_SLASHES_REGEX = /\/+$/;

export type OAuthMetadata = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
};

/** Fetch OAuth metadata from the server's well-known endpoint; null if unsupported. `signal` cancels a slow fetch. */
export async function fetchOAuthMetadata(
  mcpBaseUrl: string,
  signal?: AbortSignal,
): Promise<OAuthMetadata | null> {
  try {
    const origin = new URL(mcpBaseUrl).origin;
    const metadataUrl = `${origin}/.well-known/oauth-authorization-server`;
    const response = await fetch(metadataUrl, { signal });
    if (response.ok) {
      return (await response.json()) as OAuthMetadata;
    }
    return null;
  } catch {
    return null;
  }
}

export type OAuthConfig = {
  mcpBaseUrl: string; // e.g., http://localhost:3000/v1/links/abc123
  redirectUri?: string; // Optional custom redirect URI for deeplinks
  state?: string; // Caller-minted state, for a loopback listener bound before the auth URL exists
  // RFC 8707 Resource Indicator — binds the access token's audience to this
  // resource URI. Required for some MCPs (e.g., Cloudflare's mcp.cloudflare.com)
  // whose downstream tool calls check the token `aud` claim.
  resource?: string;
};

export type OAuthTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  tokenType: string;
};

export type OAuthCallbacks = {
  onStatus: (message: string) => void;
  onError: (error: string) => void;
};

const CALLBACK_PORT = 8914;
const CALLBACK_PATH = '/callback';
const CLIENT_NAME = 'frink';
const FALLBACK_CLIENT_NAME = 'Codex';

// Generate PKCE code verifier and challenge
function generatePKCE(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

// Generate random state for CSRF protection
export function generateState(): string {
  return randomBytes(16).toString('hex');
}

/**
 * RFC 8707 Resource Indicator: absolute URI, no fragment.
 * Returns canonical `href` for authorization and token requests.
 */
export function validateOAuthResourceIndicator(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('OAuth resource (RFC 8707) must be a non-empty absolute URI');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('OAuth resource (RFC 8707) must be a valid absolute URI');
  }
  if (parsed.hash !== '') {
    throw new Error('OAuth resource (RFC 8707) must not include a fragment');
  }
  return parsed.href;
}

export class CraftOAuth {
  private config: OAuthConfig;
  private callbacks: OAuthCallbacks;

  constructor(config: OAuthConfig, callbacks: OAuthCallbacks) {
    this.callbacks = callbacks;
    this.config = {
      ...config,
      resource: config.resource ? validateOAuthResourceIndicator(config.resource) : undefined,
    };
  }

  // Get OAuth server metadata
  private async getServerMetadata(): Promise<{
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint?: string;
  }> {
    const metadataUrl = `${this.config.mcpBaseUrl}/.well-known/oauth-authorization-server`;

    const response = await fetch(metadataUrl);
    if (!response.ok) {
      throw new Error(`Failed to get OAuth metadata: ${response.status}`);
    }

    return response.json() as Promise<{
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint?: string;
    }>;
  }

  /**
   * Register OAuth client with allowlist fallback.
   * Tries CLIENT_NAME first, falls back to FALLBACK_CLIENT_NAME if rejected.
   */
  private async registerClientWithFallback(
    registrationEndpoint: string,
  ): Promise<{ clientId: string; clientSecret?: string }> {
    this.callbacks.onStatus(`Registering client as '${CLIENT_NAME}'...`);
    try {
      const client = await this.registerClient(registrationEndpoint, CLIENT_NAME);
      this.callbacks.onStatus(`Registered as client: ${client.client_id}`);
      return { clientId: client.client_id, clientSecret: client.client_secret };
    } catch {
      this.callbacks.onStatus(
        `Registration as '${CLIENT_NAME}' failed, trying '${FALLBACK_CLIENT_NAME}'...`,
      );
      const client = await this.registerClient(registrationEndpoint, FALLBACK_CLIENT_NAME);
      this.callbacks.onStatus(`Registered as client: ${client.client_id}`);
      return { clientId: client.client_id, clientSecret: client.client_secret };
    }
  }

  // Register OAuth client dynamically
  private async registerClient(
    registrationEndpoint: string,
    clientName: string,
  ): Promise<{
    client_id: string;
    client_secret?: string;
  }> {
    const redirectUri =
      this.config.redirectUri || `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;

    const response = await fetch(registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none', // Public client
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to register OAuth client: ${error}`);
    }

    return response.json() as Promise<{
      client_id: string;
      client_secret?: string;
    }>;
  }

  // Exchange authorization code for tokens
  private async exchangeCodeForTokens(
    tokenEndpoint: string,
    code: string,
    codeVerifier: string,
    clientId: string,
    clientSecret?: string,
  ): Promise<OAuthTokens> {
    const redirectUri =
      this.config.redirectUri || `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;

    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    });
    if (clientSecret) {
      params.set('client_secret', clientSecret);
    }
    if (this.config.resource) {
      // RFC 8707 — echo the resource on the token request so the server can
      // audience-bind the access token.
      params.set('resource', this.config.resource);
    }

    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to exchange code for tokens: ${error}`);
    }

    const data = (await response.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
    };

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
      tokenType: data.token_type || 'Bearer',
    };
  }

  // Refresh access token
  async refreshAccessToken(refreshToken: string, clientId: string): Promise<OAuthTokens> {
    const metadata = await this.getServerMetadata();

    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
    });
    if (this.config.resource) {
      params.set('resource', this.config.resource);
    }

    const response = await fetch(metadata.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!response.ok) {
      throw new Error('Failed to refresh token');
    }

    const data = (await response.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
    };

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
      tokenType: data.token_type || 'Bearer',
    };
  }

  /**
   * Start OAuth without awaiting the callback: returns auth URL, state and verifier for the exchange
   * @param preloadedMetadata - Optional pre-fetched OAuth metadata to avoid duplicate fetch
   */
  async startAuthFlow(preloadedMetadata?: OAuthMetadata): Promise<{
    authUrl: string;
    state: string;
    codeVerifier: string;
    tokenEndpoint: string;
    clientId: string;
    clientSecret?: string;
  }> {
    this.callbacks.onStatus('Fetching OAuth server configuration...');
    const metadata = preloadedMetadata || (await this.getServerMetadata());

    // Register client if endpoint available
    let clientId: string;
    let clientSecret: string | undefined;
    if (metadata.registration_endpoint) {
      const reg = await this.registerClientWithFallback(metadata.registration_endpoint);
      clientId = reg.clientId;
      clientSecret = reg.clientSecret;
    } else {
      clientId = 'frink';
    }

    const pkce = generatePKCE();
    const state = this.config.state ?? generateState();
    const redirectUri =
      this.config.redirectUri || `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;

    const authUrl = new URL(metadata.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', pkce.challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (this.config.resource) {
      authUrl.searchParams.set('resource', this.config.resource);
    }

    return {
      authUrl: authUrl.toString(),
      state,
      codeVerifier: pkce.verifier,
      tokenEndpoint: metadata.token_endpoint,
      clientId,
      clientSecret,
    };
  }

  /**
   * Complete OAuth flow by exchanging code for tokens (called after deeplink callback)
   */
  async completeAuthFlow(
    code: string,
    codeVerifier: string,
    tokenEndpoint: string,
    clientId: string,
    clientSecret?: string,
  ): Promise<OAuthTokens> {
    return this.exchangeCodeForTokens(tokenEndpoint, code, codeVerifier, clientId, clientSecret);
  }
}

// Helper to extract the base MCP URL from a full MCP URL
export function getMcpBaseUrl(mcpUrl: string): string {
  // Remove /mcp or /sse suffix if present, then strip any trailing slashes so
  // callers can safely append `/.well-known/...` without producing `//`.
  return mcpUrl.replace(MCP_SUFFIX_REGEX, '').replace(TRAILING_SLASHES_REGEX, '');
}
