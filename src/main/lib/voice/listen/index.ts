/// <reference types="electron-vite/node" />
import { join } from 'node:path';
import { app, ipcMain, shell, systemPreferences, utilityProcess } from 'electron';
import { LISTENING_AUDIO, type ListeningAudio } from '../../../../shared/types/voice/listening';
import { frinkUserHome } from '../../platform/frink-home';
import { thisComputer } from '../local/files';
import { createInstall } from '../local/install';
import { createListener, type ListenerProcess, type ListeningFiles } from './engine';
import { listeningFilesFor } from './files';
import workerPath from './listen-worker?modulePath';
import { createMicrophone } from './microphone';
import { createListeningService } from './service';

function forkListener(files: ListeningFiles, backend: string): ListenerProcess {
  const paths = [files.library, files.activity, files.turn, files.words];
  return utilityProcess.fork(workerPath, [...paths, backend], {
    serviceName: 'Frink Listening',
    stdio: 'ignore',
    // The engine is not signed by Frink.
    allowLoadingUnsignedLibraries: true,
  });
}

function createService() {
  const files = listeningFilesFor(thisComputer());
  const service = createListeningService({
    install: createInstall(
      join(frinkUserHome(), '.frink', 'listening'),
      'reason' in files ? files : { ...files, spareBytes: 200_000_000, name: 'Listening' },
    ),
    listener: createListener(forkListener, (stop) => app.once('will-quit', stop)),
    microphone: createMicrophone({
      platform: process.platform,
      isolated: Boolean(process.env.FRINK_CDP_PORT),
      permissions: () => systemPreferences,
      openExternal: (url) => shell.openExternal(url),
    }),
  });
  ipcMain.on(LISTENING_AUDIO, (event, { id, samples }: ListeningAudio) =>
    service.audio(event.sender.id, id, samples),
  );
  return service;
}

let service: ReturnType<typeof createService> | null = null;

/** Made on first use, because it looks at this computer and its files. */
export function getListeningService() {
  return (service ??= createService());
}
