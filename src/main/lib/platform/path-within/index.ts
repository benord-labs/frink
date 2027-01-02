import { isAbsolute, relative, sep } from 'node:path';

/** True for `root` itself too. '..config' is a real name, so a bare startsWith('..') is wrong. */
export function isPathWithin(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
