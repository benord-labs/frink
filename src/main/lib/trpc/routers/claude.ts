import { z } from 'zod';
import { resolvePendingToolApproval } from '../../claude/ask-user-question-approval';
import { startMcpOAuth } from '../../mcp-auth';
import { publicProcedure, router } from '../index';
import { getAllMcpConfigHandler } from './claude-mcp-config';

export const claudeRouter = router({
  /**
   * Get ALL MCP servers configuration (global + all projects)
   * Returns grouped data for display in settings
   */
  getAllMcpConfig: publicProcedure.query(async () => getAllMcpConfigHandler()),

  respondToolApproval: publicProcedure
    .input(
      z.object({
        toolUseId: z.string(),
        approved: z.boolean(),
        message: z.string().optional(),
        updatedInput: z.unknown().optional(),
      }),
    )
    .mutation(({ input }) => {
      return {
        ok: resolvePendingToolApproval(input.toolUseId, {
          approved: input.approved,
          message: input.message,
          updatedInput: input.updatedInput,
        }),
      };
    }),

  /**
   * Start MCP OAuth flow for a server
   * Fetches OAuth metadata internally when needed
   */
  startMcpOAuth: publicProcedure
    .input(
      z.object({
        serverName: z.string(),
        projectPath: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      return startMcpOAuth(input.serverName, input.projectPath);
    }),
});
