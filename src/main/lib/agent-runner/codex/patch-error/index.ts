/** Why a `fileChange` item changed no file, else undefined. */
export function patchError({ status }: { status?: unknown }): string | undefined {
  if (status === 'declined') return 'Change denied by permissions';
  return status === 'failed' ? 'The change could not be applied' : undefined;
}
