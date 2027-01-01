import { app, Menu, nativeImage, type NativeImage, Tray } from 'electron';
import { resolveElectronResourcePath } from '../../lib/platform/electron-resource-path';
import type { SignLine } from './menu';
import type { MenuBar } from './sign';

function eye(isReading: boolean): NativeImage {
  const name = `noticing${isReading ? '' : 'Paused'}Template.png`;
  const image = nativeImage.createFromPath(
    resolveElectronResourcePath(app, {
      development: ['resources', 'tray', name],
      packaged: ['tray', name],
    }),
  );
  image.setTemplateImage(true);
  return image;
}

type Parts<Image, Lines> = {
  eye: (isReading: boolean) => Image;
  createTray: (image: Image) => {
    setImage: (image: Image) => void;
    setToolTip: (tip: string) => void;
    setContextMenu: (menu: Lines) => void;
    destroy: () => void;
  };
  buildMenu: (lines: SignLine[]) => Lines;
};

export const createMenuBar = (): MenuBar =>
  createEye<NativeImage, Menu>({
    eye,
    createTray: (image) => new Tray(image),
    buildMenu: (lines) => Menu.buildFromTemplate(lines),
  });

/** An eye of its own in the menu bar, whatever the owner chose for Frink's own icon there. */
export function createEye<Image extends { isEmpty: () => boolean }, Lines>(
  parts: Parts<Image, Lines>,
): MenuBar {
  let tray: ReturnType<typeof parts.createTray> | null = null;
  // The menu before stays referenced until its click has been delivered.
  let menus: Lines[] = [];
  return {
    show: ({ isReading, tip, menu }) => {
      const image = parts.eye(isReading);
      // A missing picture is no error to Electron: the eye would be there and not be seen.
      if (image.isEmpty()) throw new Error("The eye in the menu bar can't be shown.");
      tray ??= parts.createTray(image);
      tray.setImage(image);
      tray.setToolTip(tip);
      const next = parts.buildMenu(menu);
      menus = [...menus.slice(-1), next];
      tray.setContextMenu(next);
    },
    hide: () => {
      tray?.destroy();
      tray = null;
    },
  };
}
