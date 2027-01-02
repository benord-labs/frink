import type { MobileRequest } from '../../../../../shared/types/remote/mobile';
import type { MobilePeekResponses } from '../../../../../shared/types/remote/mobile-peeks';
import { answerRow, listAnswers, peekChats, undoAnswer } from '../../../brief';

type PeekRequest = Extract<MobileRequest, { type: keyof MobilePeekResponses }>;

const PEEKS = new Set<MobileRequest['type']>(['chatPeeks', 'answerPeek', 'undoPeek']);
export const isPeekRequest = (request: MobileRequest): request is PeekRequest =>
  PEEKS.has(request.type);

/** The chats a reply links to, and answers to what they wait for: the brief's own rules, so the phone
 * can do no more here than the computer's list of what needs the person. */
export async function answerPeekRequest(
  request: PeekRequest,
): Promise<MobilePeekResponses[keyof MobilePeekResponses]> {
  switch (request.type) {
    case 'chatPeeks':
      return { peeks: await peekChats(request.ids), answers: listAnswers() };
    case 'answerPeek':
      return answerRow(request);
    case 'undoPeek':
      return { undone: undoAnswer(request.id) !== null };
  }
}
