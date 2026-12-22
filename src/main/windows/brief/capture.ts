import type {
  DesktopCapturer,
  NativeImage,
  nativeImage,
  Screen,
  Size,
  SystemPreferences,
} from 'electron';
import log from 'electron-log';
import type { BriefLook } from '../../../shared/types/brief';

/** The Electron side a picture needs; tests pass a fake. */
export type CaptureHost = {
  screen: () => Pick<Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint'>;
  capturer: () => Pick<DesktopCapturer, 'getSources'>;
  permissions: () => Pick<SystemPreferences, 'getMediaAccessStatus'>;
  images: () => Pick<typeof nativeImage, 'createFromBitmap'>;
};

type Capture =
  | { image: NativeImage; problem?: undefined }
  | { image?: undefined; problem: NonNullable<BriefLook['problem']> };

const SAMPLE_WIDTH = 64;
const TEST_SIZE = { width: 512, height: 320 };

/** Every pixel black: what some systems hand over instead of saying no. */
function isBlank(image: NativeImage): boolean {
  if (image.isEmpty()) return true;
  const pixels = image.resize({ width: SAMPLE_WIDTH }).toBitmap();
  return pixels.every((value, index) => value === 0 || index % 4 === 3);
}

/** A grey fade, so a cut or a resize can be seen on it. */
function testPicture({ images }: CaptureHost): NativeImage {
  const length = TEST_SIZE.width * TEST_SIZE.height * 4;
  const pixels = Uint8Array.from({ length }, (_, at) => (at % 4 === 3 ? 255 : (at >> 3) % 256));
  return images().createFromBitmap(Buffer.from(pixels), TEST_SIZE);
}

/** One picture of the display under the cursor. The first try is what makes macOS ask. */
export async function captureScreen(host: CaptureHost): Promise<Capture> {
  // An isolated copy such as the QA app must never film the screen of the person working on it.
  if (process.env.FRINK_CDP_PORT) return { image: testPicture(host) };
  const isMac = process.platform === 'darwin';
  const screen = host.screen();
  const { id, size, scaleFactor } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const thumbnailSize: Size = {
    width: Math.round(size.width * scaleFactor),
    height: Math.round(size.height * scaleFactor),
  };
  try {
    const sources = await host.capturer().getSources({ types: ['screen'], thumbnailSize });
    // A Linux picker returns the one screen the person chose, without naming its display.
    const only = sources.length === 1 ? sources[0] : undefined;
    const image = (sources.find(({ display_id }) => display_id === String(id)) ?? only)?.thumbnail;
    // Without permission macOS still returns a picture: the wallpaper and nothing else.
    const isAllowed = !isMac || host.permissions().getMediaAccessStatus('screen') === 'granted';
    if (image && isAllowed && !isBlank(image)) return { image };
  } catch (error) {
    log.warn('[Brief] The screen could not be captured:', error);
  }
  return { problem: isMac ? 'permission' : 'failed' };
}
