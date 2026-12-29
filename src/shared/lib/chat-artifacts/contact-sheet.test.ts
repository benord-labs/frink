import { expect, it } from 'vitest';
import { cellLabel, orderCells } from './contact-sheet';

it('puts a sheet in rows by theme, each narrow to wide', () => {
  const cells = [
    { width: 1280, theme: 'dark' as const },
    { width: 390, theme: 'dark' as const },
    { width: 1280, theme: 'light' as const },
    { width: 390, theme: 'light' as const },
  ];
  expect(orderCells(cells).map(cellLabel)).toEqual([
    '390 px · Light',
    '1280 px · Light',
    '390 px · Dark',
    '1280 px · Dark',
  ]);
});
