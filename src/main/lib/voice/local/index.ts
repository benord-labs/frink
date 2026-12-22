/// <reference types="electron-vite/node" />
import { join } from 'node:path';
import { utilityProcess } from 'electron';
import { frinkUserHome } from '../../platform/frink-home';
import { createLocalEngine, type SpeechProcess } from './engine';
import { localFilesFor, thisComputer } from './files';
import { createLocalInstall, type InstalledFiles } from './install';
import workerPath from './speech-worker?modulePath';

function forkSpeechProcess(files: InstalledFiles, backend: string): SpeechProcess {
  const child = utilityProcess.fork(workerPath, [files.library, files.model, backend], {
    env: {
      ...process.env,
      AUDIOCPP_ESPEAK_DATA: files.pronunciation,
      AUDIOCPP_ESPEAK_CACHE: files.cache,
    },
    serviceName: 'Frink Voice',
    stdio: 'ignore',
    // The engine is not signed by Frink.
    allowLoadingUnsignedLibraries: true,
  });
  return child;
}

export function createLocalVoice() {
  const root = join(frinkUserHome(), '.frink', 'voice');
  const install = createLocalInstall(root, localFilesFor(thisComputer()));
  return { install, engine: createLocalEngine(forkSpeechProcess) };
}
