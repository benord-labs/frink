import { z } from 'zod';

// The table is from T3 Code (MIT, see THIRD_PARTY_LICENSES.md), whose project builds these engines.
const RELEASE = 't3-2026.11.30';
const RELEASE_URL = `https://github.com/pingdotgg/audio.cpp/releases/download/${RELEASE}/audio-${RELEASE}`;
const MODEL_REVISION = 'dac3915042a8ddfbb79f87b108214fda57e4b753';

export type PinnedFile = { url: string; size: number; sha256: string };
export type Engine = PinnedFile & {
  /** The library inside the archive. */
  library: string;
  backend: 'metal' | 'vulkan' | 'cpu';
};
export type LocalFiles = { engine: Engine; model: PinnedFile; pronunciation: PinnedFile };

const engine = (
  build: string,
  size: number,
  sha256: string,
  library: string,
  backend: Engine['backend'],
): Engine => ({ url: `${RELEASE_URL}-lib-${build}`, size, sha256, library, backend });

/** By platform and architecture. Every build can also run on the CPU. */
export const ENGINES = new Map([
  [
    'darwin-arm64',
    engine(
      'macos-arm64-metal.tar.gz',
      16_899_419,
      '0951913d94916b74bae1d192bfd1a5abf88cff6bf28eec00fd20116c1e26ae08',
      'libs/libaudiocpp.0.1.0.dylib',
      'metal',
    ),
  ],
  [
    'darwin-x64',
    engine(
      'macos-x64-cpu.tar.gz',
      18_015_764,
      '90a2ce0cbd12fc5beeaf418a020b6a7aa97165f780c4052484b10a139c0f43f3',
      'libs/libaudiocpp.0.1.0.dylib',
      'cpu',
    ),
  ],
  [
    'linux-x64',
    engine(
      'linux-x64-vulkan.tar.gz',
      49_079_881,
      '9d692b5b190dc7da6cb7fbc01bbe9dea1c874e288751a91d392aebb11e3d109a',
      'libs/libaudiocpp.so.0.1.0',
      'vulkan',
    ),
  ],
  [
    'linux-arm64',
    engine(
      'linux-arm64-vulkan.tar.gz',
      42_474_999,
      '0abd626817ef0bfed1496f27d0544053427e9168dc531d1d6a6813112fafa12c',
      'libs/libaudiocpp.so.0.1.0',
      'vulkan',
    ),
  ],
  [
    'win32-x64',
    engine(
      'windows-x64-vulkan.zip',
      36_031_915,
      'c6f7e023d869d4d353bb7f42b7086ceda778ed5259adb1caccb723aa03a293ff',
      'libs/audiocpp.dll',
      'vulkan',
    ),
  ],
  [
    'win32-arm64',
    engine(
      'windows-arm64-vulkan.zip',
      36_353_028,
      '45786c59126358fa3d7539f27857585dde5d6ba1f94339e77e6742abe9a83c1e',
      'libs/audiocpp.dll',
      'vulkan',
    ),
  ],
]);

/** The voice model, Kokoro 82M, which every platform shares. */
const MODEL: PinnedFile = {
  url: `https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/${MODEL_REVISION}/Kokoro-82M-GGUF/kokoro-82m-q8_0.gguf`,
  size: 189_550_976,
  sha256: '9a4ca6176460cdc8c7845b804c0bbe85a4791ee3ffff568a3fdadbb708c63f47',
};

/** eSpeak NG's data, which turns words into the sounds the model speaks. */
const PRONUNCIATION: PinnedFile = {
  url: `${RELEASE_URL}-espeak-ng-data.bin`,
  size: 18_383_744,
  sha256: 'aff34e02fb5c437fe6d8c08ca20b1b1ee2899c40f575e7869681f4244c9fa135',
};

export type Host = { platform: string; arch: string; glibc?: string };

/** The engine build for this computer, or why `what` cannot run on it. */
export function engineFor(
  { platform, arch, glibc }: Host,
  what: string,
): Engine | { reason: string } {
  const found = ENGINES.get(`${platform}-${arch}`);
  if (!found) return { reason: `There is no version of ${what} for your computer.` };
  // The Linux builds load on glibc 2.28 and later; without glibc the version is missing.
  const [major, minor] = (glibc ?? '0.0').split('.').map(Number);
  if (platform === 'linux' && (major < 2 || (major === 2 && minor < 28)))
    return { reason: `A newer version of Linux, with glibc 2.28 or later, is needed for ${what}.` };
  return found;
}

/** The files the voice needs on this computer, or why it cannot run on it. */
export function localFilesFor(host: Host): LocalFiles | { reason: string } {
  const engine = engineFor(host, 'this voice');
  if ('reason' in engine) return engine;
  return { engine, model: MODEL, pronunciation: PRONUNCIATION };
}

const reportSchema = z.object({
  header: z.object({ glibcVersionRuntime: z.string().optional() }),
});

/** The glibc version Node reports; missing on other systems and on Linux without glibc. */
export function thisComputer(): Host {
  const host = { platform: process.platform, arch: process.arch };
  if (host.platform !== 'linux') return host;
  // Otherwise the report looks up the name of every open connection.
  Object.assign(process.report, { excludeNetwork: true });
  const { header } = reportSchema.parse(process.report.getReport());
  return { ...host, glibc: header.glibcVersionRuntime };
}
