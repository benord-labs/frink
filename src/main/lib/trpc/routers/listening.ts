import { z } from 'zod';
import { LISTENING_HEARD } from '../../../../shared/types/voice/listening';
import { getListeningService } from '../../voice/listen';
import { publicProcedure, router } from '../index';
import { askingWindow } from './voice';

const session = z.object({ id: z.string() });

/** Dictation: its download, and one listening session at a time. */
export const listeningRouter = router({
  state: publicProcedure.query(() => getListeningService().install.state()),
  download: publicProcedure.mutation(() => getListeningService().install.download()),
  cancelDownload: publicProcedure.mutation(() => getListeningService().install.cancel()),
  remove: publicProcedure.mutation(() => getListeningService().remove()),

  /** What is heard goes to the window that asked, which then sends its microphone's audio. */
  start: publicProcedure.input(session).mutation(({ ctx, input: { id } }) => {
    const asking = askingWindow(ctx.senderWebContentsId);
    return getListeningService().start({ id, senderId: ctx.senderWebContentsId }, (heard) =>
      asking.send(LISTENING_HEARD, { id, heard }),
    );
  }),
  finish: publicProcedure
    .input(session)
    .mutation(({ input }) => getListeningService().session(input.id)?.finish()),
  cancel: publicProcedure
    .input(session)
    .mutation(({ input }) => getListeningService().session(input.id)?.cancel()),
  openMicrophoneSettings: publicProcedure.mutation(() =>
    getListeningService().openMicrophoneSettings(),
  ),
});
