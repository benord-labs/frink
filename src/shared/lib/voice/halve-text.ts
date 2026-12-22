/**
 * Two halves of `text` that a voice refused as too long: cut at the sentence end, else clause,
 * comma or space, nearest before the middle. Null when there is nothing left to cut.
 */
export function halveText(text: string): [string, string] | null {
  const middle = Math.floor(text.length / 2);
  for (const marks of [/[!.?…]\s/g, /[:;]\s/g, /[,—]\s/g, /\s/g]) {
    const breaks = [...text.matchAll(marks)].map((match) => match.index + match[0].length);
    const at = breaks.filter((index) => index <= middle).at(-1) ?? breaks[0];
    if (at !== undefined && at < text.length) return [text.slice(0, at), text.slice(at)];
  }
  const characters = Array.from(text);
  if (characters.length < 2) return null;
  const half = Math.floor(characters.length / 2);
  return [characters.slice(0, half).join(''), characters.slice(half).join('')];
}
