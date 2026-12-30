import {
  installWebhookPlugin,
  setWebhookPluginEnabled,
  uninstallWebhookPlugin,
} from '../../integrations/plugin-webhook-lifecycle';
import { TRPCError } from '@trpc/server';
import { observable } from '@trpc/server/observable';
import { app } from 'electron';
import { z } from 'zod';
import {
  isInstallablePluginId,
  isWebhookPluginId,
  isMcpPluginId,
} from '../../../../shared/integrations/installable-plugins';
import { getDatabase } from '../../db';
import { watchForGoogleKey } from '../../integrations/google-key-download';
import { readPlugins, toInstallationSnapshot } from '../../integrations/plugin-list';
import { localEndpointIo } from '../../webhooks';
import {
  unwindUnconnectedInstall,
  withGrantUnwind,
} from '../../integrations/plugin-connect-unwind';
import {
  grantUserToken,
  installMcpPlugin,
  setMcpPluginEnabled,
  uninstallMcpPlugin,
} from '../../integrations/plugin-mcp-lifecycle';
import { vendorPluginMcpStatus } from '../../mcp/runtime/vendor-plugin-mcp-status';
import { cancelVendorPluginMcpConsent } from '../../mcp/runtime/vendor-plugin-oauth';
import { publicProcedure, publicProcedureRaw, router } from '../index';

/** Any plugin the lifecycle accepts; each mutation dispatches on its kind. */
const installablePluginId = z.string().refine(isInstallablePluginId, 'Unknown plugin');

export const pluginsRouter = router({
  /**
   * Raw on purpose. Nothing here is snake_case — every key is hand-built by
   * `resolvePlugins` and `toInstallationSnapshot` — so `caseConvertOutput` has
   * nothing to fix and one thing to break: it
   * rewrites *kebab* keys too, and `runtimeSupport` is keyed by runtime id, so
   * `claude-code` arrived as `claudeCode`. The declared type still said
   * `claude-code`, so it type-checked and threw on first read in the renderer.
   */
  list: publicProcedureRaw.query(async () => ({ plugins: await readPlugins(getDatabase()) })),

  install: publicProcedure
    .input(z.object({ pluginId: installablePluginId }))
    .mutation(async ({ input }) => {
      const { pluginId } = input;
      const installation = isWebhookPluginId(pluginId)
        ? await installWebhookPlugin(getDatabase(), localEndpointIo(), pluginId)
        : (await installMcpPlugin(getDatabase(), pluginId)).installation;
      return { installation: toInstallationSnapshot(installation) };
    }),

  uninstall: publicProcedure
    .input(z.object({ pluginId: installablePluginId }))
    .mutation(async ({ input }) => {
      const { pluginId } = input;
      const tombstone = isWebhookPluginId(pluginId)
        ? await uninstallWebhookPlugin(getDatabase(), pluginId)
        : await uninstallMcpPlugin(getDatabase(), pluginId);
      return { installation: tombstone ? toInstallationSnapshot(tombstone) : null };
    }),

  /** The renderer owns the end of a browser OAuth attempt: a timeout or cancel that connected nothing leaves no install behind. */
  connectAttemptEnded: publicProcedure
    .input(z.object({ pluginId: installablePluginId }))
    .mutation(async ({ input }) => {
      await cancelVendorPluginMcpConsent(input.pluginId);
      await unwindUnconnectedInstall(getDatabase(), input.pluginId);
    }),

  setEnabled: publicProcedure
    .input(z.object({ pluginId: installablePluginId, enabled: z.boolean() }))
    .mutation(async ({ input }) => {
      const { pluginId, enabled } = input;
      const installation = isWebhookPluginId(pluginId)
        ? await setWebhookPluginEnabled(getDatabase(), pluginId, enabled)
        : await setMcpPluginEnabled(getDatabase(), pluginId, enabled);
      return { installation: toInstallationSnapshot(installation) };
    }),

  vendorMcpStatus: publicProcedure.query(() => vendorPluginMcpStatus()),

  /** Connect for a chat-only catalog plugin: install (idempotent), then the browser consent; a consent that lands nothing unwinds. */
  connectVendorMcp: publicProcedure
    .input(
      z.object({
        pluginName: z.string().refine(isMcpPluginId, 'Unknown plugin'),
        reconnect: z.boolean().optional(),
        client: z.object({ id: z.string().min(1), secret: z.string().min(1) }).optional(),
      }),
    )
    .mutation(({ input }) =>
      withGrantUnwind(
        getDatabase(),
        input.pluginName,
        async () =>
          (
            await installMcpPlugin(getDatabase(), input.pluginName, {
              reconnect: input.reconnect,
              client: input.client,
            })
          ).consent,
      ),
    ),

  /** The text of a Google key as it lands in Downloads, so nobody has to go and find the file; null when Frink can't look there. */
  googleKeyDownloaded: publicProcedure.subscription(() =>
    observable<string | null>((emit) => {
      const stop = new AbortController();
      void watchForGoogleKey(app.getPath('downloads'), stop.signal, (text) => emit.next(text));
      return () => stop.abort();
    }),
  ),

  /** Token grant for a server with no OAuth path (GitHub): validated against the vendor before it is stored; a rejected token unwinds. */
  connectUserToken: publicProcedure
    .input(
      z.object({
        pluginId: installablePluginId.refine(
          (id) => !isWebhookPluginId(id),
          'This plugin does not use a token.',
        ),
        token: z.string().trim().min(1),
      }),
    )
    .mutation(({ input }) =>
      withGrantUnwind(getDatabase(), input.pluginId, () =>
        grantUserToken(getDatabase(), input.pluginId, input.token),
      ),
    ),
});
