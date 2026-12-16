/** A test stand-in that holds only the members the code under test touches. */
export function stub<T extends object>(members: Partial<T>): T {
  // SAFETY: each test passes every member its code under test reads; no other member is touched.
  return members as T;
}
