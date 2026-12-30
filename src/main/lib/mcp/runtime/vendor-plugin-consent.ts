/** The SDK-driven half of a vendor-plugin consent (split out of vendor-plugin-oauth.ts at its size cap). */
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { getGlobalMcpServers, getMcpCredentials, updateMcpCredentialsAtomic } from '../config';
import { FrinkMcpAuthProvider, hasOAuthScopes, reachableClientMetadataUrl } from './mcp-auth-provider';
import type { FrinkMcpCredentials } from '../types';
import type { OAuthClient, VendorOAuthTarget, VendorPluginConnectResult } from './vendor-plugin-oauth';
import type { LoopbackCallback } from './vendor-plugin-oauth-http';

const CALLBACK_PATH = '/callback';
/** A Disconnect landed mid-consent; like a cancel, this is deliberate — no failure, no alert. */
export const DISCONNECTED = 'Disconnected during authorization.';

/** Slack's vendor registration names `localhost`; a client Frink registers uses the RFC 8252 loopback literal. */
function consentRedirectUrl(target: VendorOAuthTarget, port: number): string {
  const host = target.auth.kind === 'static_client' ? 'localhost' : '127.0.0.1';
  return `http://${host}:${port}${CALLBACK_PATH}`;
}

/** The client's own server turned it away: a setup mistake the user fixes with another file, so nobody is alerted. */
export const CLIENT_REFUSED = 'Google did not accept this key. Download a new file from Google and try again.';
export const CLIENT_MISSING = 'Choose the file you downloaded from Google first.';

/** The client this consent must sign in as; undefined lets Frink register itself. */
function pinnedClient(
  { auth }: VendorOAuthTarget,
  supplied: OAuthClient | undefined,
  saved: FrinkMcpCredentials['oauth'],
): OAuthClient | undefined {
  if (auth.kind === 'static_client') return { id: auth.clientId };
  if (auth.kind === 'frink_client') return undefined;
  if (supplied) return supplied;
  if (saved?.clientId && saved.clientSecret) return { id: saved.clientId, secret: saved.clientSecret };
  throw new Error(CLIENT_MISSING);
}

/** The provider for one consent: static vendor client or Frink's own identity, plus any credential worth renewing. */
async function consentProvider(
  target: VendorOAuthTarget,
  redirectUrl: string,
  state: string,
  supplied: OAuthClient | undefined,
  hooks: { onRedirect: (url: URL) => void; onTokens: (tokens: OAuthTokens, clientId: string) => Promise<void> },
): Promise<FrinkMcpAuthProvider> {
  const { serverName } = target;
  // Renew only a credential minted for this exact url and client; anything else starts over in the browser.
  const registeredUrl = (await getGlobalMcpServers())[serverName]?.url;
  const candidate = registeredUrl === target.url ? (await getMcpCredentials(serverName))?.oauth : undefined;
  const client = pinnedClient(target, supplied, candidate);
  // A supplied file always asks at the browser, even the saved one again: that is how the user picks another account.
  const renewable = !supplied && (!client || candidate?.clientId === client.id);
  const stored = renewable && hasOAuthScopes(candidate, target.auth.scope) ? candidate : undefined;
  return new FrinkMcpAuthProvider({
    redirectUrl,
    clientId: client?.id,
    clientSecret: client?.secret,
    scope: target.auth.scope,
    clientMetadataUrl: target.auth.kind === 'frink_client' ? await reachableClientMetadataUrl() : undefined,
    stored,
    state,
    ...hooks,
  });
}

export type PreparedConsent =
  | { kind: 'authorized'; result: VendorPluginConnectResult }
  | {
      kind: 'redirect';
      authUrl: string;
      cancel: () => void;
      complete: () => Promise<VendorPluginConnectResult>;
    };

type SdkConsentContext = {
  target: VendorOAuthTarget;
  port: number;
  state: string;
  callback: LoopbackCallback;
  client?: OAuthClient;
  authUrl: { promise: Promise<string>; resolve: (value: string) => void };
  /** True once a Disconnect has fenced this consent out. */
  fenced: () => boolean;
  persist: (
    tokens: OAuthTokens,
    client: OAuthClient,
    inheritedRefreshToken: string | undefined,
  ) => Promise<VendorPluginConnectResult>;
};

/** The user's own client is gone at Google: a saved copy is dropped, so the next sign-in asks for a new file. */
async function refusedClient(serverName: string, clientSecret: string | undefined): Promise<Error> {
  await updateMcpCredentialsAtomic((file) => {
    const oauth = file.servers[serverName]?.oauth;
    if (oauth && oauth.clientSecret === clientSecret) {
      oauth.clientSecret = undefined;
      oauth.reauthRequired = true;
    }
    return file;
  });
  return new Error(CLIENT_REFUSED);
}

/** Let the SDK drive: a refreshable credential renews without a browser; otherwise hand back the redirect to present. */
export async function driveSdkConsent(ctx: SdkConsentContext): Promise<PreparedConsent> {
  const { target, port, state, callback, authUrl } = ctx;
  const { serverName } = target;
  let persisted: VendorPluginConnectResult | undefined;
  // Only a silent refresh may inherit the stored refresh token; a fresh code grant stands on its own.
  let refreshing = true;
  const provider = await consentProvider(target, consentRedirectUrl(target, port), state, ctx.client, {
    onRedirect: (url) => authUrl.resolve(url.toString()),
    onTokens: async (tokens, clientId) => {
      const inherited = refreshing ? provider.tokens()?.refresh_token : undefined;
      persisted = await ctx.persist(tokens, { id: clientId, secret: provider.clientSecret }, inherited);
    },
  });
  const options = { serverUrl: target.url, scope: target.auth.scope, fetchFn: provider.fetchFn };
  const first = await auth(provider, options);
  // A Disconnect during discovery already closed the listener: never open its browser page.
  if (ctx.fenced()) throw new Error(DISCONNECTED);
  const ownClientRefused = () => target.auth.kind === 'google_client' && provider.clientRejected;
  // Google would only show its own error page for a client it just refused.
  if (ownClientRefused()) throw await refusedClient(serverName, provider.clientSecret);
  if (first === 'AUTHORIZED') {
    // Nothing will ever await the loopback code: cancelling rejects it on purpose.
    void callback.code.catch(() => {});
    callback.cancel();
    return { kind: 'authorized', result: persisted ?? { serverName } };
  }
  return {
    kind: 'redirect',
    authUrl: await authUrl.promise,
    cancel: callback.cancel,
    complete: async () => {
      const authorizationCode = await callback.code;
      refreshing = false;
      await auth(provider, { ...options, authorizationCode }).catch(async (error: unknown) => {
        throw ownClientRefused() ? await refusedClient(serverName, provider.clientSecret) : error;
      });
      return persisted ?? { serverName };
    },
  };
}

