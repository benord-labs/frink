import { z } from 'zod';
import { talk } from '../../../brief/talk';
import { isTalking } from '../../../brief/talk/current';
import { publicProcedure, router } from '../../index';
import { askingWindow } from '../voice';

const line = z.object({ id: z.string() });

/** Talking to Frink. Its state reaches the panel on `talk:state`. */
export const talkRouter = router({
  setup: publicProcedure.query(() => talk.setup()),
  isOn: publicProcedure.query(() => isTalking()),
  accept: publicProcedure.mutation(() => talk.accept()),
  start: publicProcedure.mutation(({ ctx }) =>
    talk.start(ctx.senderWebContentsId, askingWindow(ctx.senderWebContentsId)),
  ),
  /** The panel's microphone opened, or could not be used any more. */
  microphone: publicProcedure.input(z.object({ isOpen: z.boolean() })).mutation(({ input }) => {
    if (input.isOpen) talk.current()?.hears();
    else talk.current()?.lostMicrophone();
  }),
  /** Stops Frink talking. */
  press: publicProcedure.mutation(() => talk.current()?.press()),
  /** The panel finished playing a sentence. */
  played: publicProcedure
    .input(line.extend({ index: z.number().int() }))
    .mutation(({ input }) => talk.current()?.played(input.id, input.index)),
  confirm: publicProcedure
    .input(line.extend({ yes: z.boolean() }))
    .mutation(({ input }) => talk.current()?.confirm(input.id, input.yes)),
  /** Something is about to be read aloud, in any of Frink's windows. */
  giveWay: publicProcedure.mutation(() => talk.giveWay()),
  undo: publicProcedure.input(line).mutation(({ input }) => talk.current()?.undo(input.id)),
});
