import type { BriefAnswer, BriefLook, LookTo } from '../../../../shared/types/brief';
import { createBriefAnswers } from '../answer';
import { findPicture, giveBack, type Picture, readPictures, removePicture } from './pictures';
import { assertCanTake, deliverLook, listLookTargets, type LookEntry, nameOfTarget } from './send';

type LookDeps = { changed: () => void; notSent: (chat: string, reason: string) => void };

/** The picture on show, and sending it behind the same Undo as an answer. */
export function createLook({ changed, notSent }: LookDeps) {
  /** Pictures inside their Undo time, by id. */
  const sending = new Map<string, Picture>();
  const answers = createBriefAnswers<LookEntry>({
    check: assertCanTake,
    async deliver(entry, text, requestId) {
      sending.delete(entry.picture.id);
      try {
        await deliverLook(entry, text, requestId);
      } catch (error) {
        giveBack(entry.picture);
        throw error;
      }
    },
    changed,
    notSent,
  });

  return {
    async read(): Promise<BriefLook> {
      const { picture, problem } = readPictures();
      const all = answers.list();
      const refused = all.find(
        ({ rowKey, state }) => rowKey === picture?.id && state === 'refused',
      );
      if (picture) picture.targets ??= listLookTargets(picture.picked);
      return {
        picture: picture && {
          id: picture.id,
          url: `data:image/jpeg;base64,${picture.jpeg.toString('base64')}`,
          reason: refused?.reason ?? null,
          targets: (await picture.targets) ?? [],
        },
        problem,
        sends: all.filter(({ state }) => state === 'held' || state === 'sent'),
      };
    },
    /** Null when the picture is already gone. */
    async send(input: { id: string; text: string; to: LookTo }): Promise<BriefAnswer | null> {
      const { id, text, to } = input;
      const picture = findPicture(id);
      if (!picture) return null;
      const row = { chat: await nameOfTarget(to), reply: null };
      const answer = await answers.answer({ row, to, picture }, { rowKey: id, reply: null, text });
      if (answer.state === 'held') {
        sending.set(id, picture);
        removePicture(id);
      }
      return answer;
    },
    /** Takes the picture back. Null when it had already gone. */
    undo(answerId: string): BriefAnswer | null {
      const undone = answers.undo(answerId);
      const picture = undone && sending.get(undone.rowKey);
      if (!picture) return null;
      sending.delete(picture.id);
      giveBack(picture);
      return undone;
    },
  };
}
