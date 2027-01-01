import type { ErrorEvent, EventHint, makeElectronTransport } from '@sentry/electron/main';
import { readCrashPlace } from '../diagnostics/minidump-annotations';

const NOTE = 'crashpad.';
/** Chromium's notes in a crash file can hold the address of a site or a folder's name, so only
 * these are told. */
const TOLD_NOTES = new Set([
  'process_type',
  'ptype',
  'platform',
  'osarch',
  'page-allocator-mapped-size',
  'electron.v8-oom.location',
  'electron.v8-oom.is_heap_oom',
]);

const ADDRESS_KINDS = new Set(['app', 'http', 'https', 'file', 'blob', 'data', 'about']);

/** "https://bank.example/account" → "https": a page that crashed can be any site open in Frink. */
function addressKind(address: string): string {
  const kind = address.split(':')[0].toLowerCase();
  return ADDRESS_KINDS.has(kind) ? kind : 'other';
}

/** Frink's own scripts, as Sentry shortens them and as they are on disk. */
const OWN_SCRIPT = /^(?:app:\/\/|file:\/\/[^?#]*\/app\.asar)(\/[^?#]+)$/i;

/** Only a script of Frink's own is told by its path. */
function scriptAddress(address?: string): string | undefined {
  if (!address) return address;
  const own = OWN_SCRIPT.exec(address);
  return own ? `app://${own[1]}` : addressKind(address);
}

function leavePageOut({ contexts }: ErrorEvent): void {
  const electron = contexts?.electron ?? {};
  for (const [key, value] of Object.entries(electron)) {
    if (key === 'crashed_url') electron[key] = addressKind(String(value));
    if (key.startsWith(NOTE) && !TOLD_NOTES.has(key.slice(NOTE.length))) delete electron[key];
  }
}

function leaveScriptsOut({ exception }: ErrorEvent): void {
  const frames = (exception?.values ?? []).flatMap((value) => value.stacktrace?.frames ?? []);
  for (const frame of frames) {
    frame.filename = scriptAddress(frame.filename);
    frame.abs_path = scriptAddress(frame.abs_path);
  }
}

/** Told when a crash file can't be read. */
type OnFault = (fault: Error) => void;

/** The report of the crash goes out all the same, so a file that can't be read is a fault of its own. */
function placeIn(file: Item[1] | undefined, onFault: OnFault): string | null {
  if (!(file instanceof Uint8Array)) return null;
  try {
    return readCrashPlace(Buffer.from(file.buffer, file.byteOffset, file.byteLength));
  } catch (error) {
    onFault(new Error('A crash file could not be read', { cause: error }));
    return null;
  }
}

function describeCrash(event: ErrorEvent, file: Item[1] | undefined, onFault: OnFault): void {
  if (event.platform !== 'native') return;
  leavePageOut(event);
  leaveScriptsOut(event);
  if (event.exception || event.message) return;
  // Without words of its own, Sentry would put every crash under one heading.
  event.message = `${String(event.tags?.['event.process'] ?? 'unknown')} crashed at ${placeIn(file, onFault) ?? 'an unknown place'}`;
}

/** Sentry would attach the crash file, which holds pieces of the crashed process's memory: its
 * environment, and by chance a password. The report goes without it and says where it crashed. */
export function leaveMemoryOut(event: ErrorEvent, hint: EventHint, onFault: OnFault): void {
  const files = hint.attachments ?? [];
  hint.attachments = [];
  const file = files.find(({ attachmentType }) => attachmentType === 'event.minidump');
  describeCrash(event, file?.data, onFault);
}

type Envelope = Parameters<ReturnType<typeof makeElectronTransport>['send']>[0];
type Item = [header: { type: string; attachment_type?: string }, body: object | string];

/** The same for a report on its way out. One that could not be sent is kept on disk as it was and
 * sent at a later start, so it can be from a Frink that still attached the crash file. */
export function envelopeWithoutMemory([header, items]: Envelope, onFault: OnFault): Envelope {
  // SAFETY: each of Sentry's kinds of item is a header with its type, and a body.
  const all = items as Item[];
  const file = all.find(([item]) => item.attachment_type === 'event.minidump')?.[1];
  const kept = all.filter(([item]) => item.type !== 'attachment');
  for (const [{ type }, body] of kept) {
    if (type !== 'event') continue;
    // SAFETY: the body of an item of this type is the report itself.
    const event = body as ErrorEvent;
    describeCrash(event, file, onFault);
  }
  // SAFETY: an envelope may hold fewer items than it came with.
  return [header, kept] as Envelope;
}
