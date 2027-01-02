/** Windows looks for a program in the current folder before PATH, unless this variable is set. */
const GUARD = 'NoDefaultCurrentDirectoryInExePath';

/** Keeps an opened repo's own `git.exe` or `git.bat` from running in place of the installed git.
 * Windows reads this from the process that starts the program, so it must be Frink's own. */
export function ignoreProgramsInCurrentFolder(
  proc: Pick<NodeJS.Process, 'platform' | 'env'> = process,
): void {
  if (proc.platform === 'win32') proc.env[GUARD] = '1';
}

/** Frink's environment without the guard, for commands the user wrote and apps they open: there a
 * script in the current folder must still run by its bare name. */
export function envWithoutFolderGuard(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy[GUARD];
  return copy;
}
