/** The same entry of `items` for the same name, every time and everywhere (djb2 string hash). */
export function pickByName<T>(items: readonly [T, ...T[]], name: string): T {
  let hash = 5381;
  for (let i = 0; i < name.length; i++) hash = (((hash << 5) + hash) ^ name.charCodeAt(i)) >>> 0;
  return items[hash % items.length] ?? items[0];
}
