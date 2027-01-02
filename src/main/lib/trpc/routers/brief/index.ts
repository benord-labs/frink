import { z } from 'zod';
import { lookAtScreen, openScreenSettings, showBrief } from '../../../../windows/brief';
import { showFrinkAt } from '../../../../windows/tray';
import {
  answerRow,
  catchUp,
  dismissRow,
  listAnswers,
  look,
  noteRecapSeen,
  noteSeenHere,
  peekChats,
  readBrief,
  readBriefSettings,
  readLeftOut,
  readNeeds,
  routeAnswer,
  saveBriefSettings,
  setLeftOut,
  undoAnswer,
} from '../../../brief';
import { cropPicture, removePicture } from '../../../brief/look/pictures';
import { MAX_CHAT_LINKS } from '../../../../../shared/lib/chat-links';
import { publicProcedure, router } from '../../index';

const rowReply = z.object({
  rowKey: z.string(),
  reply: z.object({ messageId: z.string(), textHash: z.string() }).nullable(),
});
const target = z.union([
  z.object({
    chatId: z.string(),
    subChatId: z.string().optional(),
    messageId: z.string().optional(),
  }),
  z.object({ view: z.enum(['workqueue', 'bot', 'voice-settings', 'accounts']) }),
]);

const lookTo = z.union([
  z.object({ chatId: z.string(), subChatId: z.string() }),
  z.object({ projectId: z.string() }),
]);
const share = z.number().min(0).max(1);
const pictureId = z.object({ id: z.string() });

/** The brief: what needs the person across every chat, and their answers. */
export const briefRouter = router({
  show: publicProcedure.mutation(() => showBrief()),
  get: publicProcedure
    .input(z.object({ includeOlder: z.boolean() }))
    .query(({ input }) => readBrief(input.includeOlder)),
  needs: publicProcedure.query(() => readNeeds()),
  /** The chats that links name, by tab. */
  peek: publicProcedure
    .input(z.object({ ids: z.array(z.string().max(64)).max(MAX_CHAT_LINKS) }))
    .query(({ input }) => peekChats(input.ids)),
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
  /** The person has seen the end of a tab, whose newest message is `messageId`. */
  seen: publicProcedure
    .input(z.object({ subChatId: z.string(), messageId: z.string() }))
    .mutation(({ input }) => noteSeenHere(input.subChatId, input.messageId)),
  catchUp: publicProcedure.mutation(() => catchUp()),
  /** The person has seen a finished catch-up. */
  recapSeen: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => noteRecapSeen(input.id)),
  /** Chats the person keeps out of catch-ups, by id. */
  leftOut: publicProcedure.query(() => readLeftOut()),
  setLeftOut: publicProcedure
    .input(z.object({ chatId: z.string(), leftOut: z.boolean() }))
    .mutation(({ input }) => setLeftOut(input.chatId, input.leftOut)),
  look: publicProcedure.query(() => look.read()),
  /** `subChatId`: the row the person chose, whose chat is offered first. */
  showScreen: publicProcedure
    .input(z.object({ subChatId: z.string().nullable() }))
    .mutation(({ input }) => lookAtScreen(input.subChatId)),
  cropPicture: publicProcedure
    .input(pictureId.extend({ x: share, y: share, width: share, height: share }))
    .mutation(({ input: { id, ...area } }) => cropPicture(id, area)),
  removePicture: publicProcedure.input(pictureId).mutation(({ input }) => removePicture(input.id)),
  sendPicture: publicProcedure
    .input(pictureId.extend({ text: z.string().trim().min(1), to: lookTo }))
    .mutation(({ input }) => look.send(input)),
  undoPicture: publicProcedure.input(pictureId).mutation(({ input }) => look.undo(input.id)),
  openScreenSettings: publicProcedure.mutation(() => openScreenSettings()),
  settings: publicProcedure.query(() => readBriefSettings()),
  saveSettings: publicProcedure
    .input(
      z
        .object({
          shortcut: z.string().nullable(),
          lookShortcut: z.string().nullable(),
          talkShortcut: z.string().nullable(),
          plainWords: z.boolean(),
          catchUp: z.boolean(),
        })
        .partial(),
    )
    .mutation(({ input }) => saveBriefSettings(input)),
  openTarget: publicProcedure.input(target).mutation(({ input }) => showFrinkAt(input)),
});
