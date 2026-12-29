/** The front of Frink's voxel head, one letter for each cube. A test holds it to the model. */
const ROWS = [
  '       a       ',
  '       b   b   ',
  'b   b  b ba   a',
  ' bb abbaabb ab ',
  ' ababbabbabbbb ',
  '  bbbbbbbbbbb  ',
  '  bbbbcbcbbbb  ',
  ' bbbcccccccbbb ',
  ' abddddcddddbb ',
  '  ddeedddeedd  ',
  '  fdecdcdcedf  ',
  '  fddddfddddf  ',
  '  fccccfccccf  ',
  '   ccghhggcc   ',
  '   ccccccccc   ',
];

/** His hair takes the character's colour. */
const FILLS = {
  a: 'hairLight',
  b: 'hair',
  c: '#f4c28a',
  d: '#2b2b45',
  e: '#d6efff',
  f: '#e2a56d',
  g: '#7a3b2e',
  h: '#ffffff',
};

export const FRINK_PIXELS_WIDE = ROWS[0].length;

/** Pixels of one colour as a single path, in units of one cube from the top left. */
export const FRINK_PIXELS = Object.entries(FILLS).map(([letter, fill]) => ({
  fill,
  path: ROWS.flatMap((row, y) =>
    [...row].map((cube, x) => (cube === letter ? `M${x} ${y}h1v1h-1z` : '')),
  ).join(''),
}));
