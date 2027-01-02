/**
 * Integrations Router
 * The trigger accounts this machine holds; there is no other place an account can live.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { getDatabase } from '../../db';
import { localIntegrationRows, triggerRelayStatus, WEBHOOK_ENDPOINT_LIMIT } from '../../webhooks';
import { publicProcedure, router } from '../index';
import {
  createTriggerEndpointProcedures,
  MISSING_ACCOUNT_RESULT,
} from './integrations-trigger-endpoints';
import {
  createLocalTriggerProcedures,
  localDeactivate,
  localDisconnect,
  localIdField,
  localList,
  localRotate,
} from './local-trigger-endpoints';

export const integrationsRouter = router({
  /** Every trigger account on this machine. */
  list: publicProcedure.query(() => localIntegrationRows(getDatabase())),

  ...createLocalTriggerProcedures(),

  /** Forget a trigger account this machine holds. */
  disconnectIntegration: publicProcedure
    .input(
      z.object({
        integrationId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      const local = await localDisconnect(input.integrationId);
      if (!local) throw new TRPCError({ code: 'NOT_FOUND', message: 'Integration not found' });
      return local;
    }),

  listWebhookEndpoints: publicProcedure
    .input(z.object({ integrationId: z.string().min(1) }))
    .query(async ({ input }) => {
      return (await localList(input.integrationId)) ?? MISSING_ACCOUNT_RESULT;
    }),

  ...createTriggerEndpointProcedures({ endpointLimit: WEBHOOK_ENDPOINT_LIMIT }),

  /** The public address every trigger on this machine hangs off, and whether it is answering. */
  getTriggerRelay: publicProcedure.query(() => triggerRelayStatus()),

  rotateWebhookEndpoint: publicProcedure
    .input(
      z.object({
        integrationId: z.string().min(1),
        webhookId: localIdField(),
      }),
    )
    .mutation(async ({ input }) => {
      return (await localRotate(input.integrationId, input.webhookId)) ?? MISSING_ACCOUNT_RESULT;
    }),

  deactivateWebhookEndpoint: publicProcedure
    .input(
      z.object({
        integrationId: z.string().min(1),
        webhookId: localIdField(),
      }),
    )
    .mutation(async ({ input }) => {
      return (
        (await localDeactivate(input.integrationId, input.webhookId)) ?? MISSING_ACCOUNT_RESULT
      );
    }),
});
