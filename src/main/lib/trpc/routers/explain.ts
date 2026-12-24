import { type WebContents, webContents } from 'electron';
import { z } from 'zod';
import {
  EXPLAIN_TEXT,
  type ExplainRequest,
  type ExplainResult,
  type ExplainText,
  explainRequestSchema,
} from '../../../../shared/types/explain';
import { cancelExplain, explain, prepareExplain } from '../../claude/explain';
import { publicProcedure, router } from '../index';

/** Explains for the window that asked: it gets the words as they arrive, and closing it stops them. */
export async function explainTo(
  asking: WebContents | undefined,
  request: ExplainRequest,
): Promise<ExplainResult> {
  const { id } = request;
  const onClosed = () => cancelExplain(id);
  asking?.once('destroyed', onClosed);
  try {
    return await explain(request, (text) => {
      if (asking && !asking.isDestroyed())
        asking.send(EXPLAIN_TEXT, { id, text } satisfies ExplainText);
    });
  } finally {
    asking?.off('destroyed', onClosed);
  }
}

export const explainRouter = router({
  prepare: publicProcedure
    .input(z.object({ chatId: z.string() }))
    .mutation(({ input }) => prepareExplain(input.chatId)),
  ask: publicProcedure
    .input(explainRequestSchema)
    .mutation(({ ctx, input }) =>
      explainTo(webContents.fromId(ctx.senderWebContentsId ?? -1), input),
    ),
  cancel: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => cancelExplain(input.id)),
});
