import { buildVoxelFrink } from '../mascot/voxel-frink-model';

type PixelTone = 'hair' | 'hairLight' | 'plain';

/** Pixels of one colour as a single path, in units of one voxel from the top left. */
type PixelLayer = { color: number; tone: PixelTone; path: string };

export const FRINK_PIXELS_WIDE = 15;
const LEFT = -7;
const TOP = 31;

/** The bottom row. His teeth reach over it, and on a white page they would look like a gap. */
const CHIN_Y = 17;
const CHIN_Z = 4;

const HAIR = 0x7c4dba;
const HAIR_LIGHT = 0xa37be0;

function toneOf(color: number): PixelTone {
  if (color === HAIR) return 'hair';
  return color === HAIR_LIGHT ? 'hairLight' : 'plain';
}

/** Frink's voxel head seen from the front: the nearest cube of each column of depth. */
function flattenHead(): PixelLayer[] {
  const nearest = new Map<string, { x: number; y: number; z: number; color: number }>();
  for (const { name, voxels } of buildVoxelFrink()) {
    if (name !== 'head') continue;
    for (const voxel of voxels) {
      if (voxel.y === CHIN_Y && voxel.z > CHIN_Z) continue;
      const key = `${voxel.x},${voxel.y}`;
      if ((nearest.get(key)?.z ?? -Infinity) < voxel.z) nearest.set(key, voxel);
    }
  }
  const paths = new Map<number, string>();
  for (const { x, y, color } of nearest.values()) {
    paths.set(color, `${paths.get(color) ?? ''}M${x - LEFT} ${TOP - y}h1v1h-1z`);
  }
  return Array.from(paths, ([color, path]) => ({ color, tone: toneOf(color), path }));
}

export const FRINK_PIXELS = flattenHead();
