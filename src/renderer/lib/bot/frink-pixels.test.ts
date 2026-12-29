import { expect, it } from 'vitest';
import { FRINK_PIXELS } from '../../../shared/lib/bot/character';
import { buildVoxelFrink } from '../mascot/voxel-frink-model';

const LEFT = -7;
const TOP = 31;
/** The bottom row. His teeth reach over it, and on a white page they would look like a gap. */
const CHIN_Y = 17;
const CHIN_Z = 4;
/** His hair takes the bot's colour, so the drawing names it instead. */
const HAIR = new Map([
  [0x7c4dba, 'hair'],
  [0xa37be0, 'hairLight'],
]);
const nameOf = (colour: number): string =>
  HAIR.get(colour) ?? `#${colour.toString(16).padStart(6, '0')}`;

it('draws the front of Frink’s voxel head: the nearest cube of each column of depth', () => {
  const head = buildVoxelFrink().find(({ name }) => name === 'head');
  const nearest = new Map<string, { z: number; fill: string }>();
  for (const { x, y, z, color } of head?.voxels ?? []) {
    if (y === CHIN_Y && z > CHIN_Z) continue;
    const at = `M${x - LEFT} ${TOP - y}`;
    if ((nearest.get(at)?.z ?? -Infinity) < z) nearest.set(at, { z, fill: nameOf(color) });
  }
  const drawn = FRINK_PIXELS.flatMap(({ fill, path }) =>
    (path.match(/M\d+ \d+/g) ?? []).map((at) => [at, fill] as const),
  );
  expect(new Map(drawn)).toEqual(new Map([...nearest].map(([at, { fill }]) => [at, fill])));
});
