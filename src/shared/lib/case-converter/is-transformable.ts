type UnknownRecord = Record<string, unknown>;

/** Any non-null object that is not an array; unlike `isPlainObject`, class instances pass. */
export const isRecord = (v: unknown): v is UnknownRecord =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isPlainObject = (v: unknown): v is UnknownRecord => {
  if (!isRecord(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || proto === Object.prototype;
};

export const isTransformable = (v: unknown): boolean => Array.isArray(v) || isPlainObject(v);
