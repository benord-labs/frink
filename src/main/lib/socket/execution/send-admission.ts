import { Mutex } from 'async-mutex';
import { getActiveExecution } from '../streaming/execution-registry';

const admissions = new Map<string, Mutex>();

export type SendOptions = {
  rejectIfBusy: boolean;
  /** A last check once the message is admitted and nothing is saved; it throws to refuse. */
  beforeSend?: () => Promise<void>;
  /** Only Frink's bot sets it: its chats refuse every other message. */
  fromBot?: boolean;
};

export class ChatBusyError extends Error {
  constructor() {
    super('This chat is already running. Wait for it to finish or stop it first.');
  }
}

export class DuplicateMessageError extends Error {
  constructor() {
    super('This message is already saved. Check the chat before sending again.');
  }
}

/** Runs `work` while no message can be admitted to the sub-chat's executor. */
export async function withAdmissionHeld<T>(subChatId: string, work: () => Promise<T>): Promise<T> {
  let mutex = admissions.get(subChatId);
  if (!mutex) {
    mutex = new Mutex();
    admissions.set(subChatId, mutex);
  }
  try {
    return await mutex.runExclusive(work);
  } finally {
    if (!mutex.isLocked() && admissions.get(subChatId) === mutex) admissions.delete(subChatId);
  }
}

/** Holds admission on every sub-chat at once, in a fixed order so two callers never deadlock. */
export function withAdmissionsHeld<T>(subChatIds: string[], work: () => Promise<T>): Promise<T> {
  const [first, ...rest] = [...subChatIds].sort();
  if (first === undefined) return work();
  return withAdmissionHeld(first, () => withAdmissionsHeld(rest, work));
}

/** Serializes persistence through executor registration, without taking the transcript mutex. */
export function withMessageAdmission(
  subChatId: string,
  rejectIfBusy: boolean,
  dispatch: (started: (error?: Error) => void) => Promise<void>,
  alreadyPersisted?: () => Promise<boolean>,
): Promise<void> {
  return withAdmissionHeld(subChatId, async () => {
    // A persisted user message does not prove executor admission succeeded.
    if (await alreadyPersisted?.()) throw new DuplicateMessageError();
    // A background wait has no execution: the send adopts it, exactly as a desktop send does.
    if (rejectIfBusy && getActiveExecution(subChatId)) throw new ChatBusyError();
    let acknowledge!: (error?: Error) => void;
    const claimed = new Promise<void>((resolve, reject) => {
      let acknowledged = false;
      acknowledge = (error) => {
        if (acknowledged) return;
        acknowledged = true;
        if (error) reject(error);
        else resolve();
      };
    });
    // Attach a rejection handler before dispatch can reject its acknowledgement synchronously.
    await Promise.all([dispatch(acknowledge), claimed]);
  });
}
