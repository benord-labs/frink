import { TRPCError } from '@trpc/server';
import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import { getDatabase } from '../../db';
import { listClaimedPaths } from '../../db/repos/projects';
import { terminalManager } from '../../terminal/manager';
import { type DevServerLink, watchDevServers } from '../../terminal/port-manager';
import type { TerminalEvent } from '../../terminal/types';
import { publicProcedure, router } from '../index';

export const terminalRouter = router({
  /**
   * Create or attach to an existing terminal session.
   * Returns serializedState for recovery if reattaching.
   */
  createOrAttach: publicProcedure
    .input(
      z.object({
        paneId: z.string().min(1),
        workspaceId: z.string().optional(),
        cols: z.number().int().positive().optional(),
        rows: z.number().int().positive().optional(),
        cwd: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        const result = await terminalManager.createOrAttach(input);
        return {
          paneId: input.paneId,
          isNew: result.isNew,
          serializedState: result.serializedState,
        };
      } catch (err) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Failed to create terminal',
        });
      }
    }),

  write: publicProcedure
    .input(
      z.object({
        paneId: z.string().min(1),
        data: z.string(),
      }),
    )
    .mutation(({ input }) => {
      terminalManager.write(input);
    }),

  resize: publicProcedure
    .input(
      z.object({
        paneId: z.string().min(1),
        cols: z.number().int().positive(),
        rows: z.number().int().positive(),
      }),
    )
    .mutation(({ input }) => {
      terminalManager.resize(input);
    }),

  /**
   * Kill terminal session - actually terminate it.
   */
  kill: publicProcedure
    .input(
      z.object({
        paneId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      await terminalManager.kill(input);
    }),

  /**
   * Detach from terminal - keep session alive.
   * Called on component unmount. Stores serialized state for recovery.
   */
  detach: publicProcedure
    .input(
      z.object({
        paneId: z.string().min(1),
        serializedState: z.string().optional(),
      }),
    )
    .mutation(({ input }) => {
      terminalManager.detach(input);
    }),

  /**
   * Clear scrollback buffer for terminal (used by Cmd+K / clear command)
   */
  clearScrollback: publicProcedure
    .input(z.object({ paneId: z.string().min(1) }))
    .mutation(({ input }) => {
      terminalManager.clearScrollback(input);
    }),

  stream: publicProcedure.input(z.string().min(1)).subscription(({ input: paneId }) => {
    return observable<TerminalEvent>((emit) => {
      const onData = (data: string) => {
        emit.next({ type: 'data', data });
      };

      const onExit = (exitCode: number, signal?: number) => {
        emit.next({ type: 'exit', exitCode, signal });
        emit.complete();
      };

      terminalManager.on(`data:${paneId}`, onData);
      terminalManager.on(`exit:${paneId}`, onExit);

      return () => {
        terminalManager.off(`data:${paneId}`, onData);
        terminalManager.off(`exit:${paneId}`, onExit);
      };
    });
  }),

  /** Dev servers running from inside a chat's folder; sends the full list on subscribe and on change. */
  devServers: publicProcedure
    .input(z.object({ path: z.string().min(1) }))
    .subscription(({ input }) => {
      return observable<DevServerLink[]>((emit) =>
        watchDevServers(
          input.path,
          (links) => emit.next(links),
          undefined,
          (gitRoots) => listClaimedPaths(getDatabase(), gitRoots),
        ),
      );
    }),
});
