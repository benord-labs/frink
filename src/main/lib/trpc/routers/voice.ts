import { webContents } from 'electron';
import { z } from 'zod';
import {
  LOCAL_VOICE_CHANGED,
  type DownloadState,
  VOICE_CHUNK,
  VOICE_END,
  VOICE_ENGINES,
  type VoiceChunk,
  type VoiceEnd,
} from '../../../../shared/types/voice';
import type { TalkState } from '../../../../shared/types/talk';
import type { ListeningHeard } from '../../../../shared/types/voice/listening';
import { getVoiceService } from '../../voice';
import { publicProcedure, router } from '../index';

const requestId = z.object({ id: z.string() });

/** The window that asked, for as long as it is open. */
export function askingWindow(senderId: number | undefined) {
  const live = () => {
    const contents = senderId === undefined ? undefined : webContents.fromId(senderId);
    return contents && !contents.isDestroyed() ? contents : null;
  };
  return {
    isOpen: () => live() !== null,
    send: (
      channel: string,
      payload: VoiceChunk | VoiceEnd | DownloadState | ListeningHeard | TalkState,
    ) => live()?.send(channel, payload),
  };
}

export const voiceRouter = router({
  settings: publicProcedure.query(() => getVoiceService().settings.get()),
  saveSettings: publicProcedure
    .input(
      z.object({
        engine: z.enum(VOICE_ENGINES).optional(),
        voices: z.record(z.enum(VOICE_ENGINES), z.string().nullable()).optional(),
        speed: z.number().min(0.5).max(2).optional(),
      }),
    )
    .mutation(({ input }) => getVoiceService().settings.save(input)),
  voices: publicProcedure
    .input(z.object({ engine: z.enum(VOICE_ENGINES) }))
    .query(({ input }) => getVoiceService().voices(input.engine)),

  localState: publicProcedure.query(() => getVoiceService().install.state()),
  downloadLocal: publicProcedure.mutation(({ ctx }) => {
    const asking = askingWindow(ctx.senderWebContentsId);
    return getVoiceService().install.download((state: DownloadState) =>
      asking.send(LOCAL_VOICE_CHANGED, state),
    );
  }),
  cancelDownload: publicProcedure.mutation(() => getVoiceService().install.cancel()),
  removeLocal: publicProcedure.mutation(() => getVoiceService().removeLocal()),

  elevenLabsKey: publicProcedure.query(() => ({ saved: getVoiceService().settings.hasKey() })),
  saveElevenLabsKey: publicProcedure
    .input(z.object({ key: z.string().trim().min(1) }))
    .mutation(({ input }) => {
      getVoiceService().settings.saveKey(input.key);
      return { saved: true };
    }),
  removeElevenLabsKey: publicProcedure.mutation(() => {
    getVoiceService().settings.removeKey();
    return { saved: false };
  }),

  speak: publicProcedure
    .input(requestId.extend({ text: z.string() }))
    .mutation(({ ctx, input }) => {
      const asking = askingWindow(ctx.senderWebContentsId);
      getVoiceService().speak(input, {
        isOpen: asking.isOpen,
        chunk: (chunk) => asking.send(VOICE_CHUNK, chunk),
        end: (end) => asking.send(VOICE_END, end),
      });
    }),
  stop: publicProcedure.input(requestId).mutation(({ input }) => getVoiceService().stop(input.id)),
});
