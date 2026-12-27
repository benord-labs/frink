/** What the owner reads when an app is not running; `name` is the app's name. */
export const STOPPED = {
  notSetUp: (name: string) => `${name} isn't set up yet.`,
  notRunning: (name: string) => `${name} isn't running.`,
  cancelled: (name: string) => `You stopped ${name} before it was ready.`,
  folderGone: (name: string, folder: string) =>
    `${name}'s folder isn't at ${folder} anymore. Put it back, or remove the app.`,
  badFile: (name: string) =>
    `${name}'s frink-app.json is missing or has a mistake in it, so Frink didn't start it.`,
  otherApp: (name: string) =>
    `There's a different app in ${name}'s folder now. Remove ${name}, then add the new one.`,
  needsProgram: (name: string, program: string) =>
    program
      ? `${name} needs ${program}, but it isn't on this computer. Install it, then try again.`
      : `${name} needs a program that isn't on this computer. The details may say which one.`,
  noLsof: () => 'Frink needs lsof to run apps on this computer. Install it, then try again.',
  setupFailed: (name: string) => `${name} couldn't finish setting up.`,
  endedEarly: (name: string) => `${name} stopped before it was ready.`,
  noAnswer: (name: string, port: number) =>
    `${name} didn't answer in time at 127.0.0.1:${port}, the address Frink gave it.`,
  portTaken: (name: string, port: number) =>
    `Another program is using the address ${name} needs (127.0.0.1:${port}). Close it or restart your computer, then try again.`,
  openToNetwork: (name: string) =>
    `${name} was open to other devices on your network, so Frink stopped it. It has to listen on 127.0.0.1 only.`,
  badAnswer: (name: string) => `${name} started, but it didn't answer the way Frink expects.`,
  keepsStopping: (name: string) =>
    `${name} keeps stopping, so Frink won't start it again by itself.`,
  noToken: (name: string) =>
    `Frink couldn't read its saved passwords, so ${name} can't start. Restart Frink, then try again.`,
  failed: (name: string) => `${name} couldn't start.`,
};
