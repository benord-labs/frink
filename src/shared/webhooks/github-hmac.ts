import crypto from 'node:crypto';

export function buildGithubSignature(secret: string, rawBody: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

export function verifyGithubSignatureHeader(
  signatureHeader: string | null | undefined,
  secret: string,
  rawBody: string,
): boolean {
  if (!signatureHeader?.startsWith('sha256=')) {
    return false;
  }
  const expected = buildGithubSignature(secret, rawBody);
  try {
    return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
  } catch {
    return false;
  }
}
