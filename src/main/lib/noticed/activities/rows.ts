import type { Look } from '../seen';
import type { Stay } from './things';

/** The cells of each row by what the row starts with. */
function rowsOf({ parts }: Look): Map<string, string[]> {
  const rows = parts
    .filter(({ role }) => role === 'row')
    .map((part) => (part.text ?? '').split('|'));
  return new Map(
    rows
      .filter((cells) => cells.length > 1)
      .map(([name = '', ...cells]) => [name.trim(), cells.map((cell) => cell.trim())]),
  );
}

/** The columns in which a row that stayed has something else than before. */
function columnsChanged(before: Look, after: Look): Set<number> {
  const old = rowsOf(before);
  const changed = [...rowsOf(after)].flatMap(([name, cells]) => {
    const was = old.get(name);
    return was
      ? cells.flatMap((cell, column) => (cell && cell !== was[column] ? [column] : []))
      : [];
  });
  return new Set(changed);
}

/** Rows with nothing in a column that was seen being filled. An empty cell alone says nothing: most
 * tables have them. */
export function rowsLeftEmpty(stays: Stay[]) {
  const last = stays.at(-1)!;
  const filled = new Set<number>();
  let changed: Stay | null = null;
  for (const [index, stay] of stays.entries()) {
    const before = stays[index - 1];
    const columns = before ? columnsChanged(before.look, stay.look) : new Set<number>();
    if (columns.size > 0) changed = stay;
    for (const column of columns) filled.add(column);
  }
  const names = [...rowsOf(last.look)]
    .filter(([name, cells]) => name && cells.some((cell, column) => !cell && filled.has(column)))
    .map(([name]) => name);
  return changed && names.length > 0 ? { names, changed, last } : null;
}
