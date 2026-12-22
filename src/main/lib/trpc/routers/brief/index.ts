import { z } from 'zod';
import { showBrief } from '../../../../windows/brief';
import { showFrinkAt } from '../../../../windows/tray';
import {
  answerRow,
  dismissRow,
  listAnswers,
  readBrief,
  readBriefSettings,
  routeAnswer,
  saveBriefSettings,
  undoAnswer,
} from '../../../brief';
import { publicProcedure, router } from '../../index';

const rowReply = z.object({
  rowKey: z.string(),
  reply: z.object({ messageId: z.string(), textHash: z.string() }).nullable(),
});
const target = z.union([
  z.object({ chatId: z.string(), subChatId: z.string().optional() }),
  z.object({ view: z.literal('workqueue') }),
]);

/** The brief: what needs the person across every chat, and their answers. */
export const briefRouter = router({
  show: publicProcedure.mutation(() => showBrief()),
  get: publicProcedure
    .input(z.object({ includeOlder: z.boolean() }))
    .query(({ input }) => readBrief(input.includeOlder)),
  answer: publicProcedure
    .input(rowReply.extend({ text: z.string().trim().min(1) }))
    .mutation(({ input }) => answerRow(input)),
  route: publicProcedure
    .input(
      z.object({
        text: z.string().trim().min(1),
        openKey: z.string(),
        rowKeys: z.array(z.string()),
      }),
    )
    .mutation(({ input }) => routeAnswer(input)),
  undo: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => undoAnswer(input.id)),
  answers: publicProcedure.query(() => listAnswers()),
  dismiss: publicProcedure.input(rowReply).mutation(({ input }) => dismissRow(input)),
  settings: publicProcedure.query(() => readBriefSettings()),
  saveSettings: publicProcedure
    .input(z.object({ shortcut: z.string().nullable(), plainWords: z.boolean() }).partial())
    .mutation(({ input }) => saveBriefSettings(input)),
  openTarget: publicProcedure.input(target).mutation(({ input }) => showFrinkAt(input)),
});
