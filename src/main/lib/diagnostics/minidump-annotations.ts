/**
 * Reads the Crashpad annotation objects (Chromium crash keys such as `page-allocator-mapped-size`
 * or `process_type`) out of a minidump without symbols or an external stackwalker.
 *
 * Struct layouts follow rust-minidump and sentry-electron's minidump parser (both MIT):
 * https://github.com/rust-minidump/rust-minidump · https://github.com/getsentry/sentry-electron
 */

const MINIDUMP_SIGNATURE = 'MDMP';
const HEADER_BYTES = 32;
// Low 16 bits of MINIDUMP_HEADER.version; the high bits carry the writer's implementation stamp.
const MINIDUMP_VERSION = 0xa793;
const CRASHPAD_INFO_STREAM_TYPE = 0x43500001;
const MODULE_LIST_STREAM_TYPE = 4;
const EXCEPTION_STREAM_TYPE = 6;
const SYSTEM_INFO_STREAM_TYPE = 7;
const MODULE_BYTES = 108;
// A Mac app links over a thousand of the system's libraries.
const MAX_LISTED_MODULES = 10_000;
/** Where a saved set of registers keeps the next instruction, by processor: x64 and arm64. */
const INSTRUCTION_AT = new Map([
  [9, 248],
  [12, 264],
]);
const DIRECTORY_ENTRY_BYTES = 12;
const MODULE_LINK_BYTES = 12;
const ANNOTATION_BYTES = 12;
const STRING_ANNOTATION_TYPE = 1;
const MAX_MODULES = 1_000;
const MAX_ANNOTATIONS = 1_000;
const MAX_STRING_BYTES = 100 * 1_024;

type Location = { size: number; rva: number };

/** Crashpad annotation objects by name: Chromium crash keys plus Electron's own `process_type`. */
export type CrashpadAnnotations = Record<string, string>;

function readLocation(buf: Buffer, at: number): Location {
  return { size: buf.readUInt32LE(at), rva: buf.readUInt32LE(at + 4) };
}

function slice(buf: Buffer, location: Location): Buffer {
  if (location.rva + location.size > buf.length) throw new RangeError('location past end');
  return buf.subarray(location.rva, location.rva + location.size);
}

/** Crashpad strings are a u32 byte length followed by UTF-8 bytes. */
function readString(buf: Buffer, rva: number): string {
  const length = buf.readUInt32LE(rva);
  if (length > MAX_STRING_BYTES || rva + 4 + length > buf.length) {
    throw new RangeError('string past end');
  }
  return buf.toString('utf8', rva + 4, rva + 4 + length);
}

// MinidumpModuleCrashpadInfo: version u32, list_annotations, simple_annotations, annotation_objects.
function readAnnotationObjects(buf: Buffer, moduleInfo: Location, into: CrashpadAnnotations): void {
  const info = slice(buf, moduleInfo);
  if (info.length === 0) return;
  const objects = slice(buf, readLocation(info, 20));
  // A module without crash keys links an empty object list; it must not end the walk.
  if (objects.length < 4) return;
  const count = objects.readUInt32LE(0);
  if (count > MAX_ANNOTATIONS) throw new RangeError('annotation count');
  for (let index = 0; index < count; index += 1) {
    // MinidumpAnnotation: name rva u32, type u16, reserved u16, value rva u32.
    const at = 4 + index * ANNOTATION_BYTES;
    if (objects.readUInt16LE(at + 4) !== STRING_ANNOTATION_TYPE) continue;
    into[readString(buf, objects.readUInt32LE(at))] = readString(buf, objects.readUInt32LE(at + 8));
  }
}

// MinidumpCrashpadInfo: version u32, report_id 16 bytes, client_id 16 bytes, simple_annotations,
// module_list (of MinidumpModuleCrashpadInfoLink: module index u32, location).
function readCrashpadInfo(buf: Buffer, stream: Location) {
  const modules = slice(buf, readLocation(slice(buf, stream), 44));
  const count = modules.readUInt32LE(0);
  if (count > MAX_MODULES) throw new RangeError('module count');
  const annotations: CrashpadAnnotations = {};
  for (let index = 0; index < count; index += 1) {
    readAnnotationObjects(
      buf,
      readLocation(modules, 4 + index * MODULE_LINK_BYTES + 4),
      annotations,
    );
  }
  return annotations;
}

function hasDumpHeader(buf: Buffer): boolean {
  if (buf.length < HEADER_BYTES || buf.toString('latin1', 0, 4) !== MINIDUMP_SIGNATURE)
    return false;
  return (buf.readUInt32LE(4) & 0xffff) === MINIDUMP_VERSION;
}

/** Where a stream lies, or undefined when the dump has none of that type. */
function findStream(buf: Buffer, type: number): Location | undefined {
  const streamCount = buf.readUInt32LE(8);
  const directoryRva = buf.readUInt32LE(12);
  const end = directoryRva + streamCount * DIRECTORY_ENTRY_BYTES;
  if (directoryRva < HEADER_BYTES || end > buf.length) throw new RangeError('stream directory');
  for (let at = directoryRva; at < end; at += DIRECTORY_ENTRY_BYTES) {
    if (buf.readUInt32LE(at) === type) return readLocation(buf, at + 4);
  }
  return undefined;
}

/** `{}` for a minidump without Crashpad annotations; `null` for anything truncated or not a minidump. */
export function readCrashpadAnnotations(buf: Buffer): CrashpadAnnotations | null {
  if (!hasDumpHeader(buf)) return null;
  try {
    const stream = findStream(buf, CRASHPAD_INFO_STREAM_TYPE);
    return stream ? readCrashpadInfo(buf, stream) : {};
  } catch {
    // A truncated or malformed dump is no evidence; crash handling must not fail on it.
    return null;
  }
}

// MinidumpModule: base u64, size u32, checksum u32, timestamp u32, name rva u32, ...
function findModuleAt(buf: Buffer, address: bigint): { name: string; base: bigint } | undefined {
  const stream = findStream(buf, MODULE_LIST_STREAM_TYPE);
  if (!stream) return undefined;
  const modules = slice(buf, stream);
  const count = modules.readUInt32LE(0);
  if (count > MAX_LISTED_MODULES) throw new RangeError('module count');
  for (let index = 0; index < count; index += 1) {
    const at = 4 + index * MODULE_BYTES;
    const base = modules.readBigUInt64LE(at);
    if (address < base || address >= base + BigInt(modules.readUInt32LE(at + 8))) continue;
    // A minidump string is a u32 byte length followed by UTF-16.
    const nameRva = modules.readUInt32LE(at + 20);
    const path = slice(buf, { rva: nameRva + 4, size: buf.readUInt32LE(nameRva) });
    return { name: path.toString('utf16le').split(/[\\/]/).at(-1) ?? '', base };
  }
  return undefined;
}

/** Where the process crashed, as a place in a program file: "Electron Framework+0x1f2e3d". It says
 * nothing of what was in memory. Null when the dump doesn't tell; throws on one it can't read. */
export function readCrashPlace(buf: Buffer): string | null {
  if (!hasDumpHeader(buf)) throw new RangeError('not a minidump');
  const system = findStream(buf, SYSTEM_INFO_STREAM_TYPE);
  const exception = findStream(buf, EXCEPTION_STREAM_TYPE);
  if (!system || !exception) return null;
  const instructionAt = INSTRUCTION_AT.get(slice(buf, system).readUInt16LE(0));
  if (instructionAt === undefined) return null;
  // The registers, as the exception's own address is on a Mac the one it failed to reach.
  const registers = slice(buf, readLocation(slice(buf, exception), 160));
  const address = registers.readBigUInt64LE(instructionAt);
  const module = findModuleAt(buf, address);
  return module ? `${module.name}+0x${(address - module.base).toString(16)}` : null;
}
