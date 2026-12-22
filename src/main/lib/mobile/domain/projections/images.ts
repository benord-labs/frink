export function isImagePart(part: Record<string, unknown>): boolean {
  if (part.type === 'data-image') return true;
  return (
    part.type === 'file' && typeof part.mimeType === 'string' && part.mimeType.startsWith('image/')
  );
}
