/**
 * Keeps the QA app off the screen, out of focus and silent while DevTools drives and records it.
 * boot.sh loads this before the app bundle (`electron --require`) unless FRINK_QA_VISIBLE=1.
 *
 * The window is never shown. A window created with `show: false` still draws, animates and answers
 * DevTools at full speed, so all this has to do is stop the app from ever raising it.
 */
const Module = require('node:module');
const electron = require('electron');

const { app, dialog, Notification, shell } = electron;

const SEE_IT = 'Boot again with FRINK_QA_VISIBLE=1 if you need to see it.';
const noop = () => {};
const skip = (what) => console.log(`[hidden-app] Skipped opening ${what}. ${SEE_IT}`);

app.commandLine.appendSwitch('mute-audio');
app.focus = noop;
// Refusing is how macOS treats an app run from source, so Frink's own cards can be driven.
Notification.prototype.show = process.env.FRINK_QA_REFUSE_NOTICES
  ? function refuse() {
      this.emit('failed', {}, 'refused for QA');
    }
  : noop;

// An icon in the menu bar is on the person's screen too. The log says what it would have shown.
class HiddenTray {
  setImage() {}
  setTitle() {}
  on() {}
  setToolTip(text) {
    console.log(`[hidden-app] Menu bar: ${text}`);
  }
  setContextMenu(menu) {
    console.log(`[hidden-app] Menu: ${menu.items.map(({ label }) => label || '-').join(' | ')}`);
  }
  popUpContextMenu() {}
  destroy() {
    console.log('[hidden-app] Menu bar: gone');
  }
}
// Electron's own exports can't be replaced, so the app is given these instead.
const hidden = Object.create(electron, { Tray: { value: HiddenTray, enumerable: true } });
const load = Module._load;
Module._load = (request, ...rest) =>
  request === 'electron' ? hidden : load.call(Module, request, ...rest);

app.on('browser-window-created', (_event, window) => {
  // A second lock: whatever still raises the window raises a transparent one.
  window.setOpacity(0);
  // A page can ask for full screen, which takes the whole screen without calling anything below.
  window.setFullScreenable(false);
  let shown = true;
  const raise = () => {
    shown = true;
  };
  Object.assign(window, {
    show: raise,
    showInactive: raise,
    hide: () => {
      shown = false;
    },
    focus: noop,
    restore: noop,
    minimize: noop,
    maximize: noop,
    setFullScreen: noop,
    // The app pauses previews in a window nobody is looking at; a recording is looking at it. Only a
    // window the app itself hid, such as a panel it closed, counts as unseen until it is shown again.
    isVisible: () => shown,
    isFocused: () => shown,
  });
});
app.on('web-contents-created', (_event, contents) => {
  // A page's popup is on screen before `browser-window-created` can hide it, so it is made hidden.
  const { setWindowOpenHandler } = contents;
  const hidden = (answer) => ({
    ...answer,
    overrideBrowserWindowOptions: { ...answer.overrideBrowserWindowOptions, show: false },
  });
  Object.assign(contents, {
    openDevTools: noop,
    toggleDevTools: noop,
    setWindowOpenHandler: (handler) =>
      setWindowOpenHandler.call(contents, (details) => hidden(handler(details))),
  });
});

// Another app opening would take the person's focus just as the QA app's own window would.
shell.openExternal = async (url) => skip(url);
shell.showItemInFolder = (path) => skip(path);
shell.openPath = async (path) => {
  skip(path);
  return '';
};

// Nobody can answer a native dialog here. A message box gets its last button, Cancel in a question:
// Electron draws the page's confirm() and alert() with one, and the page waits for the answer.
dialog.showMessageBox = async (...args) => {
  const { message, buttons = ['OK'] } = args.at(-1);
  console.log(`[hidden-app] Answered "${buttons.at(-1)}" to: ${message}. ${SEE_IT}`);
  return { response: buttons.length - 1, checkboxChecked: false };
};
// A file picker has no safe answer, so it fails at once instead of hanging the flow.
const refuse = async () => {
  throw new Error(`The hidden QA app can't show a file picker. ${SEE_IT}`);
};
Object.assign(dialog, { showOpenDialog: refuse, showSaveDialog: refuse });
// Electron and Frink report a failed start here; unseen, it has to end the boot instead.
dialog.showErrorBox = (title, content) => {
  console.error(`[hidden-app] ${title}\n${content}`);
  app.exit(1);
};
